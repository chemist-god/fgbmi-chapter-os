import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MemberStatus, Prisma } from '@prisma/client';
import {
  canChangeMemberStatus,
  memberCreateSchema,
  MemberCreateInput,
  MemberListQuery,
  MEMBER_STATUS_TRANSITIONS,
  memberStatusChangeSchema,
  MemberStatusChangeInput,
  MemberStatusHistoryRow,
  memberUpdateSchema,
  MemberUpdateInput,
  normalizePhone,
  Paginated,
  MemberBasic,
  todayInZone,
} from '@chapter-os/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { nextMemberNumber } from '../common/counters';
import { dateIn, dateOut, diff, paginate } from '../common/util';
import { Actor, can, canReadMember } from '../policy/policy';
import { toBasic, toDetail } from './member.serializer';
import { FilesService, processPhoto } from '../files/files.service';

type Parsed = Partial<z.output<typeof memberCreateSchema>>;
type Tx = Prisma.TransactionClient;

/** Append one status-history row. Call inside the transaction that changes the status. */
export async function recordStatusChange(
  tx: Tx,
  row: {
    tenantId: string;
    memberId: string;
    fromStatus: MemberStatus | null;
    toStatus: MemberStatus;
    effectiveDate: Date;
    reason: string;
    changedBy: string | null;
  },
) {
  await tx.membershipStatusHistory.create({ data: row });
}

/** Search across names, member number and phone. Every word must match some field. */
export function memberSearchWhere(search?: string): Prisma.MemberWhereInput {
  if (!search) return {};
  const words = search.split(/\s+/).filter(Boolean).slice(0, 5);
  return {
    AND: words.map((w) => {
      const digits = w.replace(/\D/g, '').replace(/^0/, '');
      return {
        OR: [
          { firstName: { contains: w, mode: 'insensitive' } },
          { lastName: { contains: w, mode: 'insensitive' } },
          { middleName: { contains: w, mode: 'insensitive' } },
          { memberNumber: { contains: w, mode: 'insensitive' } },
          ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
        ],
      };
    }),
  };
}

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly files: FilesService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  async list(actor: Actor, q: MemberListQuery): Promise<Paginated<MemberBasic>> {
    const where: Prisma.MemberWhereInput = {
      deletedAt: null,
      ...(q.status ? { status: q.status } : { status: { not: 'archived' } }),
      ...memberSearchWhere(q.search),
    };
    const [rows, total] = await Promise.all([
      this.db(actor).member.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        ...paginate(q.page, q.pageSize),
      }),
      this.db(actor).member.count({ where }),
    ]);
    return { data: rows.map(toBasic), meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  async findOrThrow(actor: Actor, id: string) {
    const m = await this.db(actor).member.findFirst({ where: { id, deletedAt: null } });
    if (!m) throw notFound('Member');
    return m;
  }

  async get(actor: Actor, id: string) {
    if (!canReadMember(actor, id)) throw forbidden();
    return toDetail(await this.findOrThrow(actor, id), actor);
  }

  // ---------- photo ----------

  /** Replace the member's photo. The upload is re-encoded (processPhoto) before it is stored. */
  async setPhoto(actor: Actor, id: string, upload: Express.Multer.File | undefined) {
    if (!upload?.buffer?.length) throw badRequest('FILE_REQUIRED', 'Choose a photo to upload');
    const m = await this.findOrThrow(actor, id);
    if (m.erasedAt) throw conflict('MEMBER_ERASED', 'This member was erased');
    const image = await processPhoto(upload.buffer);
    let oldKey: string | undefined;
    // Upload before the transaction: a slow provider must not hold a database connection.
    const stored = await this.files.store({
      tenantId: m.tenantId,
      purpose: 'member_photo',
      body: image.body,
      contentType: 'image/jpeg',
      extension: 'jpg',
      width: image.width,
      height: image.height,
      createdBy: actor.userId,
    });
    try {
      const updated = await this.db(actor).$transaction(async (tx) => {
        const file = await this.files.record(tx, stored);
        // Compare-and-set on the old photo id, so two simultaneous uploads can't both win.
        const res = await tx.member.updateMany({
          where: { id, photoFileId: m.photoFileId },
          data: { photoFileId: file.id },
        });
        if (res.count !== 1)
          throw conflict('PHOTO_CHANGED_CONCURRENTLY', 'The photo was changed meanwhile; retry');
        if (m.photoFileId) oldKey = (await this.files.markDeleted(tx, m.photoFileId)).storageKey;
        await this.audit.record(tx, actor, {
          action: 'member.photo_set',
          entityType: 'member',
          entityId: id,
          before: { photoFileId: m.photoFileId },
          after: { photoFileId: file.id },
        });
        return tx.member.findUniqueOrThrow({ where: { id } });
      });
      if (oldKey) await this.files.discard(oldKey);
      return toDetail(updated, actor);
    } catch (e) {
      await this.files.discard(stored.storageKey);
      throw e;
    }
  }

  async removePhoto(actor: Actor, id: string) {
    const m = await this.findOrThrow(actor, id);
    if (!m.photoFileId) return toDetail(m, actor);
    let oldKey: string | undefined;
    const updated = await this.db(actor).$transaction(async (tx) => {
      const res = await tx.member.updateMany({
        where: { id, photoFileId: m.photoFileId },
        data: { photoFileId: null },
      });
      if (res.count !== 1)
        throw conflict('PHOTO_CHANGED_CONCURRENTLY', 'The photo was changed meanwhile; retry');
      oldKey = (await this.files.markDeleted(tx, m.photoFileId!)).storageKey;
      await this.audit.record(tx, actor, {
        action: 'member.photo_removed',
        entityType: 'member',
        entityId: id,
        before: { photoFileId: m.photoFileId },
        after: { photoFileId: null },
      });
      return tx.member.findUniqueOrThrow({ where: { id } });
    });
    if (oldKey) await this.files.discard(oldKey);
    return toDetail(updated, actor);
  }

  /** The photo is personal data: same rule as the other PII fields (or the member themself). */
  async photo(actor: Actor, id: string) {
    if (!canReadMember(actor, id, true)) throw forbidden();
    const m = await this.findOrThrow(actor, id);
    if (!m.photoFileId) throw notFound('Photo');
    const file = await this.db(actor).storedFile.findUnique({ where: { id: m.photoFileId } });
    if (!file) throw notFound('Photo');
    return this.files.streamable(file);
  }

  /** Map validated input to DB columns, normalising phone and email. */
  private toData(input: Parsed) {
    const data: Prisma.MemberUncheckedUpdateInput = {};
    const copy = [
      'firstName',
      'middleName',
      'lastName',
      'gender',
      'profession',
      'professionalCategory',
      'employer',
      'residentialAddress',
    ] as const;
    for (const k of copy)
      if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
    if (input.phone !== undefined) {
      const phone = input.phone ? normalizePhone(input.phone) : null;
      if (input.phone && !phone) {
        throw badRequest('VALIDATION_ERROR', 'Some fields are invalid', [
          { path: 'phone', message: 'Not a valid phone number' },
        ]);
      }
      data.phone = phone;
    }
    if (input.email !== undefined) data.email = input.email ? input.email.toLowerCase() : null;
    if (input.dob !== undefined) data.dob = dateIn(input.dob);
    if (input.joinDate !== undefined) data.joinDate = dateIn(input.joinDate);
    if (input.customFields !== undefined)
      data.customFields = input.customFields as Prisma.InputJsonValue;
    return data;
  }

  private async assertNoDuplicate(
    actor: Actor,
    phone: string | null | undefined,
    exceptId?: string,
  ) {
    if (!phone) return;
    const existing = await this.db(actor).member.findFirst({
      where: { phone, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    if (existing) {
      throw conflict('DUPLICATE_PHONE', 'Another member already has this phone number', {
        memberId: existing.id,
        memberNumber: existing.memberNumber,
      });
    }
  }

  async create(actor: Actor, input: MemberCreateInput) {
    const parsed = memberCreateSchema.parse(input);
    const data = this.toData(parsed);
    await this.assertNoDuplicate(actor, data.phone as string | null);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });

    const member = await this.db(actor).$transaction(async (tx) => {
      const memberNumber =
        parsed.memberNumber || (await nextMemberNumber(tx, tenant.id, tenant.memberNumberPrefix));
      const m = await tx.member.create({
        data: {
          ...(data as Prisma.MemberUncheckedCreateInput),
          tenantId: tenant.id,
          memberNumber,
          firstName: parsed.firstName,
          lastName: parsed.lastName,
          status: parsed.status,
        },
      });
      await recordStatusChange(tx, {
        tenantId: tenant.id,
        memberId: m.id,
        fromStatus: null,
        toStatus: m.status,
        effectiveDate: m.joinDate ?? dateIn(todayInZone(tenant.timezone))!,
        reason: 'Registered',
        changedBy: actor.userId,
      });
      await this.audit.record(tx, actor, {
        action: 'member.create',
        entityType: 'member',
        entityId: m.id,
        after: m,
      });
      return m;
    });
    this.events.emit(EVENTS.memberCreated, {
      tenantId: tenant.id,
      actorUserId: actor.userId,
      entityId: member.id,
    });
    return toDetail(member, actor);
  }

  async update(actor: Actor, id: string, input: MemberUpdateInput) {
    const before = await this.findOrThrow(actor, id);
    if (before.erasedAt) throw conflict('MEMBER_ERASED', 'This member record was erased');
    const parsed = memberUpdateSchema.parse(input) as Parsed;
    const data = this.toData(parsed);
    if (parsed.memberNumber) data.memberNumber = parsed.memberNumber;
    if (data.phone !== undefined)
      await this.assertNoDuplicate(actor, data.phone as string | null, id);

    const updated = await this.db(actor).$transaction(async (tx) => {
      const m = await tx.member.update({ where: { id }, data });
      if (before.userId) await this.syncLogin(tx, before.userId, before, m);
      const d = diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (d.changed) {
        await this.audit.record(tx, actor, {
          action: 'member.update',
          entityType: 'member',
          entityId: id,
          before: d.before,
          after: d.after,
        });
      }
      return m;
    });
    this.events.emit(EVENTS.memberUpdated, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: id,
    });
    return toDetail(updated, actor);
  }

  /** People log in with the phone or email on their record, so a change there moves the login. */
  private async syncLogin(
    tx: Tx,
    userId: string,
    before: { phone: string | null; email: string | null },
    after: { phone: string | null; email: string | null },
  ) {
    const change: { phone?: string | null; email?: string | null } = {};
    if (after.phone !== before.phone) change.phone = after.phone;
    if (after.email !== before.email) change.email = after.email;
    if (!Object.keys(change).length) return;
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    const next = { phone: user.phone, email: user.email, ...change };
    if (!next.phone && !next.email)
      throw conflict(
        'LOGIN_NEEDS_IDENTIFIER',
        'This member logs in with these details; keep a phone number or an email',
      );
    const taken = await tx.user.findFirst({
      where: {
        id: { not: userId },
        OR: [
          ...(change.phone ? [{ phone: change.phone }] : []),
          ...(change.email ? [{ email: change.email }] : []),
        ],
      },
    });
    if (taken)
      throw conflict('IDENTIFIER_IN_USE', 'This phone or email is already used by another login');
    await tx.user.update({ where: { id: userId }, data: change });
  }

  /**
   * The only way to change a member's status after registration: the change must be allowed by
   * MEMBER_STATUS_TRANSITIONS, needs a reason, and writes a history row and an audit row.
   */
  async changeStatus(actor: Actor, id: string, input: MemberStatusChangeInput) {
    const { status: to, reason, effectiveDate } = memberStatusChangeSchema.parse(input);
    const before = await this.findOrThrow(actor, id);
    if (before.erasedAt) throw conflict('MEMBER_ERASED', 'This member record was erased');
    const from = before.status;
    if (from === to) throw conflict('STATUS_UNCHANGED', `The member is already ${to}`);
    if (!canChangeMemberStatus(from, to)) {
      throw conflict('INVALID_STATUS_TRANSITION', `A member cannot go from ${from} to ${to}`, {
        from,
        to,
        allowed: MEMBER_STATUS_TRANSITIONS[from],
      });
    }
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const effective = dateIn(effectiveDate ?? todayInZone(tenant.timezone))!;

    const updated = await this.db(actor).$transaction(async (tx) => {
      // Guard against a concurrent change: only update if the status is still what we checked.
      const res = await tx.member.updateMany({ where: { id, status: from }, data: { status: to } });
      if (res.count === 0)
        throw conflict('STATUS_CHANGED_CONCURRENTLY', 'The status was changed by someone else');
      await recordStatusChange(tx, {
        tenantId: tenant.id,
        memberId: id,
        fromStatus: from,
        toStatus: to,
        effectiveDate: effective,
        reason,
        changedBy: actor.userId,
      });
      await this.audit.record(tx, actor, {
        action: 'member.status_change',
        entityType: 'member',
        entityId: id,
        before: { status: from },
        after: { status: to, reason, effectiveDate: dateOut(effective) },
      });
      return tx.member.findUniqueOrThrow({ where: { id } });
    });
    this.events.emit(EVENTS.memberStatusChanged, {
      tenantId: tenant.id,
      actorUserId: actor.userId,
      entityId: id,
      from,
      to,
    });
    return toDetail(updated, actor);
  }

  async archive(actor: Actor, id: string, reason = 'Archived') {
    return this.changeStatus(actor, id, { status: 'archived', reason });
  }

  async statusHistory(actor: Actor, id: string): Promise<MemberStatusHistoryRow[]> {
    await this.findOrThrow(actor, id);
    const rows = await this.db(actor).membershipStatusHistory.findMany({
      where: { memberId: id },
      orderBy: [{ createdAt: 'desc' }],
    });
    const userIds = [...new Set(rows.map((r) => r.changedBy).filter(Boolean))] as string[];
    const people = await this.db(actor).member.findMany({ where: { userId: { in: userIds } } });
    const name = (uid: string | null) => {
      const m = people.find((p) => p.userId === uid);
      return m ? `${m.firstName} ${m.lastName}` : 'System';
    };
    return rows.map((r) => ({
      id: r.id,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      effectiveDate: dateOut(r.effectiveDate)!,
      reason: r.reason,
      changedBy: name(r.changedBy),
      at: r.createdAt.toISOString(),
    }));
  }

  async history(actor: Actor, id: string) {
    await this.findOrThrow(actor, id);
    const logs = await this.db(actor).auditLog.findMany({
      where: { entityType: 'member', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const userIds = [...new Set(logs.map((l) => l.actorUserId).filter(Boolean))] as string[];
    const actors = await this.db(actor).member.findMany({ where: { userId: { in: userIds } } });
    const name = (uid: string | null) => {
      const m = actors.find((a) => a.userId === uid);
      return m ? `${m.firstName} ${m.lastName}` : 'System';
    };
    const showPii = can(actor, 'members.read_pii');
    const PII = new Set([
      'dob',
      'gender',
      'email',
      'employer',
      'residentialAddress',
      'photoFileId',
      'customFields',
    ]);
    const redact = (v: unknown) => {
      if (showPii || !v || typeof v !== 'object') return v;
      return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, PII.has(k) ? '•••' : val]));
    };
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      at: l.createdAt.toISOString(),
      by: name(l.actorUserId),
      before: redact(l.before),
      after: redact(l.after),
    }));
  }

  /** Data export on request (privacy): everything the chapter holds about one member. */
  async export(actor: Actor, id: string) {
    const m = await this.findOrThrow(actor, id);
    const db = this.db(actor);
    const [attendance, subscriptions, cards, tickets, statuses] = await Promise.all([
      db.attendanceRecord.findMany({
        where: { memberId: id, deletedAt: null },
        include: { meeting: true },
      }),
      db.memberSubscription.findMany({
        where: { memberId: id },
        include: { payments: true, plan: true },
      }),
      db.membershipCard.findMany({ where: { memberId: id } }),
      db.breakfastTicket.findMany({
        where: { memberId: id },
        include: { payments: true, ticketType: true, event: { include: { meeting: true } } },
      }),
      db.membershipStatusHistory.findMany({
        where: { memberId: id },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    await db.$transaction((tx) =>
      this.audit.record(tx, actor, { action: 'member.export', entityType: 'member', entityId: id }),
    );
    return {
      exportedAt: new Date().toISOString(),
      member: { ...m, dob: dateOut(m.dob), joinDate: dateOut(m.joinDate) },
      attendance: attendance.map((a) => ({
        date: dateOut(a.meeting.meetingDate),
        type: a.meeting.type,
        method: a.method,
      })),
      subscriptions: subscriptions.map((s) => ({
        plan: s.plan.name,
        periodStart: dateOut(s.periodStart),
        periodEnd: dateOut(s.periodEnd),
        amountDueMinor: s.amountDueMinor,
        status: s.status,
        payments: s.payments.map((p) => ({
          amountMinor: p.amountMinor,
          method: p.method,
          paidAt: p.paidAt,
          voided: !!p.voidedAt,
        })),
      })),
      cards: cards.map((c) => ({
        cardNumber: c.cardNumber,
        status: c.status,
        issuedAt: dateOut(c.issuedAt),
      })),
      breakfastTickets: tickets.map((t) => ({
        date: dateOut(t.event.meeting.meetingDate),
        ticketType: t.ticketType.name,
        amountDueMinor: t.amountDueMinor,
        status: t.status,
        payments: t.payments.map((p) => ({
          amountMinor: p.amountMinor,
          method: p.method,
          paidAt: p.paidAt,
          voided: !!p.voidedAt,
        })),
      })),
      statusHistory: statuses.map((h) => ({
        from: h.fromStatus,
        to: h.toStatus,
        effectiveDate: dateOut(h.effectiveDate),
        reason: h.reason,
      })),
    };
  }

  /**
   * Erasure on request: anonymise personal data but keep attendance and payment rows linked to
   * the (now anonymous) member so chapter totals stay correct. The login is disabled.
   */
  async erase(actor: Actor, id: string) {
    const m = await this.findOrThrow(actor, id);
    if (m.erasedAt) return { ok: true };
    let photoKey: string | undefined;
    await this.db(actor).$transaction(async (tx) => {
      await tx.member.update({
        where: { id },
        data: {
          firstName: 'Erased',
          middleName: null,
          lastName: 'Member',
          phone: null,
          email: null,
          dob: null,
          gender: null,
          profession: null,
          professionalCategory: null,
          employer: null,
          residentialAddress: null,
          photoFileId: null,
          customFields: {},
          status: 'archived',
          erasedAt: new Date(),
          userId: null,
        },
      });
      if (m.status !== 'archived') {
        await recordStatusChange(tx, {
          tenantId: m.tenantId,
          memberId: id,
          fromStatus: m.status,
          toStatus: 'archived',
          effectiveDate: dateIn(todayInZone())!,
          reason: 'Erased on request',
          changedBy: actor.userId,
        });
      }
      if (m.userId) {
        await tx.user.update({
          where: { id: m.userId },
          data: { status: 'disabled', passwordHash: null, email: null, phone: null },
        });
        await tx.session.updateMany({
          where: { userId: m.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      if (m.photoFileId) photoKey = (await this.files.markDeleted(tx, m.photoFileId)).storageKey;
      // Follow-up notes about the member are personal data too.
      await tx.followUp.updateMany({
        where: { memberId: id },
        data: { details: null, outcomeNote: null },
      });
      // Earlier audit entries about the member keep the action, not the personal values (DL-078);
      // the database allows only this one-time redaction of an audit row.
      await tx.$executeRaw`
        UPDATE audit_logs
        SET before = redact_personal(before), after = redact_personal(after), redacted_at = now()
        WHERE tenant_id = ${m.tenantId}::uuid AND entity_id = ${id}::uuid AND redacted_at IS NULL`;
      // The spreadsheet row the member was imported from.
      await tx.importRow.updateMany({
        where: { createdEntityId: id },
        data: { raw: {}, normalised: Prisma.DbNull },
      });
      // The audit row records that erasure happened, without copying the erased data.
      await this.audit.record(tx, actor, {
        action: 'member.erase',
        entityType: 'member',
        entityId: id,
        after: { memberNumber: m.memberNumber },
      });
    });
    if (photoKey) await this.files.discard(photoKey);
    this.events.emit(EVENTS.memberErased, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: id,
    });
    return { ok: true };
  }
}
