import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import {
  FOLLOW_UP_CLOSED,
  FOLLOW_UP_TRANSITIONS,
  FollowUpAssignee,
  FollowUpCreateInput,
  followUpCreateSchema,
  FollowUpListQuery,
  FollowUpProgressInput,
  followUpProgressSchema,
  FollowUpRow,
  FollowUpStatus,
  FollowUpSuggestion,
  FollowUpUpdateInput,
  followUpUpdateSchema,
  formatMoney,
  Paginated,
  todayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, paginate } from '../common/util';
import { SettingsService } from '../settings/settings.service';
import { AttendanceService } from '../attendance/attendance.service';
import { can, type Actor } from '../policy/policy';

const CLOSED = [...FOLLOW_UP_CLOSED];
/** Roles carrying one of these can be given follow-ups. */
const ASSIGNABLE_PERMISSIONS = ['follow_ups.update_assigned', 'follow_ups.manage'];
const SUGGESTION_LIMIT = 100;

const include = { unit: true, member: true, assignee: true } as const;
type FollowUpWithRefs = Prisma.FollowUpGetPayload<{ include: typeof include }>;

const person = (m: {
  id: string;
  memberNumber: string;
  firstName: string;
  lastName: string;
  phone: string | null;
}) => ({
  id: m.id,
  memberNumber: m.memberNumber,
  firstName: m.firstName,
  lastName: m.lastName,
  phone: m.phone,
});

@Injectable()
export class FollowUpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly settings: SettingsService,
    private readonly attendance: AttendanceService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async today(actor: Actor) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    return todayInZone(tenant.timezone);
  }

  private canManage(actor: Actor, unitPath: string) {
    return can(actor, 'follow_ups.manage', { unitPath });
  }

  /** Assignee and managers of the unit read outcome notes (DL-047); readers see status only. */
  private canReadOutcome(actor: Actor, f: FollowUpWithRefs) {
    return (
      (!!actor.memberId && f.assigneeMemberId === actor.memberId) ||
      this.canManage(actor, f.unit.path)
    );
  }

  private canSee(actor: Actor, f: FollowUpWithRefs) {
    return can(actor, 'follow_ups.read') || this.canReadOutcome(actor, f);
  }

  private toRow(actor: Actor, f: FollowUpWithRefs, today: string): FollowUpRow {
    const readOutcome = this.canReadOutcome(actor, f);
    const due = dateOut(f.dueDate)!;
    return {
      id: f.id,
      unit: { id: f.unit.id, name: f.unit.name },
      member: person(f.member),
      assignee: f.assignee
        ? { id: f.assignee.id, firstName: f.assignee.firstName, lastName: f.assignee.lastName }
        : null,
      reason: f.reason,
      relatedId: f.relatedId,
      details: f.details,
      dueDate: due,
      status: f.status,
      overdue: due < today && !CLOSED.includes(f.status),
      ...(readOutcome ? { outcomeNote: f.outcomeNote } : {}),
      canReadOutcome: readOutcome,
      completedAt: f.completedAt?.toISOString() ?? null,
      createdAt: f.createdAt.toISOString(),
    };
  }

  /** Paths of the units where the actor may manage follow-ups. */
  private managedPaths(actor: Actor) {
    return [
      ...new Set(
        actor.grants.filter((g) => g.permission === 'follow_ups.manage').map((g) => g.unitPath),
      ),
    ];
  }

  private async findVisible(actor: Actor, id: string) {
    const f = await this.db(actor).followUp.findUnique({ where: { id }, include });
    if (!f || !this.canSee(actor, f)) throw notFound('Follow-up');
    return f;
  }

  // ---------- reads ----------
  async list(actor: Actor, q: FollowUpListQuery): Promise<Paginated<FollowUpRow>> {
    const today = await this.today(actor);
    let scope: Prisma.FollowUpWhereInput;
    if (q.view === 'mine') {
      if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
      scope = { assigneeMemberId: actor.memberId };
    } else if (can(actor, 'follow_ups.read')) {
      scope = {};
    } else {
      const paths = this.managedPaths(actor);
      if (!paths.length) throw forbidden();
      scope = { unit: { OR: paths.map((p) => ({ path: { startsWith: p } })) } };
    }
    const state: Prisma.FollowUpWhereInput =
      q.state === 'open'
        ? { status: { notIn: CLOSED } }
        : q.state === 'closed'
          ? { status: { in: CLOSED } }
          : q.state === 'overdue'
            ? { status: { notIn: CLOSED }, dueDate: { lt: dateIn(today)! } }
            : {};
    const where: Prisma.FollowUpWhereInput = {
      AND: [
        scope,
        state,
        { status: q.status, reason: q.reason, memberId: q.memberId, member: { deletedAt: null } },
      ],
    };
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.followUp.findMany({
        where,
        include,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        ...paginate(q.page, q.pageSize),
      }),
      db.followUp.count({ where }),
    ]);
    return {
      data: rows.map((r) => this.toRow(actor, r, today)),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async get(actor: Actor, id: string) {
    const f = await this.findVisible(actor, id);
    return this.toRow(actor, f, await this.today(actor));
  }

  /** People who can be given follow-ups of a unit: role holders in its subtree. */
  async assignees(actor: Actor, unitId?: string): Promise<FollowUpAssignee[]> {
    const unit = await this.resolveUnit(actor, unitId);
    const today = dateIn(await this.today(actor))!;
    const rows = await this.eligibleAssignments(actor, unit.path, today);
    const seen = new Set<string>();
    return rows
      .filter((a) => !seen.has(a.memberId) && !!seen.add(a.memberId))
      .map((a) => ({
        memberId: a.member.id,
        firstName: a.member.firstName,
        lastName: a.member.lastName,
        unitName: a.unit.name,
      }))
      .sort((a, b) => a.lastName.localeCompare(b.lastName));
  }

  private eligibleAssignments(actor: Actor, unitPath: string, today: Date, memberId?: string) {
    return this.db(actor).unitAssignment.findMany({
      where: {
        memberId,
        unit: { path: { startsWith: unitPath } },
        startDate: { lte: today },
        OR: [{ endDate: null }, { endDate: { gt: today } }],
        role: { permissions: { some: { permissionKey: { in: ASSIGNABLE_PERMISSIONS } } } },
        member: { deletedAt: null, erasedAt: null },
      },
      include: { member: true, unit: true },
    });
  }

  private async assertAssignable(actor: Actor, unitPath: string, memberId: string) {
    const today = dateIn(await this.today(actor))!;
    const found = await this.eligibleAssignments(actor, unitPath, today, memberId);
    if (!found.length)
      throw badRequest(
        'INVALID_ASSIGNEE',
        'Follow-ups go to someone holding a follow-up role in this unit or below it',
      );
  }

  /** The unit a new follow-up belongs to; defaults to the creator's only managed unit. */
  private async resolveUnit(actor: Actor, unitId?: string) {
    const db = this.db(actor);
    if (unitId) {
      const unit = await db.orgUnit.findUnique({ where: { id: unitId } });
      if (!unit) throw notFound('Unit');
      if (!this.canManage(actor, unit.path)) throw forbidden();
      return unit;
    }
    const units = [
      ...new Set(
        actor.grants.filter((g) => g.permission === 'follow_ups.manage').map((g) => g.unitId),
      ),
    ];
    if (units.length !== 1)
      throw badRequest('UNIT_REQUIRED', 'Choose which unit this follow-up belongs to');
    return db.orgUnit.findUniqueOrThrow({ where: { id: units[0] } });
  }

  private async assertNotPast(actor: Actor, dueDate: string) {
    if (dueDate < (await this.today(actor)))
      throw badRequest('DUE_DATE_PAST', 'The due date cannot be in the past');
  }

  // ---------- writes ----------
  async create(actor: Actor, input: FollowUpCreateInput) {
    const data = followUpCreateSchema.parse(input);
    const db = this.db(actor);
    const unit = await this.resolveUnit(actor, data.unitId);
    const member = await db.member.findUnique({ where: { id: data.memberId } });
    if (!member || member.deletedAt) throw notFound('Member');
    if (member.erasedAt) throw conflict('MEMBER_ERASED', 'This member was erased');
    await this.assertNotPast(actor, data.dueDate);
    if (data.reason === 'subscription' && data.relatedId) {
      const sub = await db.memberSubscription.findUnique({ where: { id: data.relatedId } });
      if (!sub || sub.memberId !== member.id)
        throw badRequest('INVALID_RELATED', 'These dues are not this member’s');
    }
    if (data.reason === 'breakfast_ticket' && data.relatedId) {
      const t = await db.breakfastTicket.findUnique({ where: { id: data.relatedId } });
      if (!t || t.memberId !== member.id)
        throw badRequest('INVALID_RELATED', 'This ticket is not this member’s');
    }
    if (data.assigneeMemberId) await this.assertAssignable(actor, unit.path, data.assigneeMemberId);

    const created = await db.$transaction(async (tx) => {
      // One open follow-up per member and matter: serialise creations for the member.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${member.id}))`;
      const open = await tx.followUp.findFirst({
        where: {
          memberId: member.id,
          reason: data.reason,
          relatedId: data.relatedId ?? null,
          status: { notIn: CLOSED },
        },
      });
      if (open)
        throw conflict('FOLLOW_UP_EXISTS', 'This member already has an open follow-up for this', {
          id: open.id,
        });
      const f = await tx.followUp.create({
        data: {
          tenantId: actor.tenantId!,
          unitId: unit.id,
          memberId: member.id,
          assigneeMemberId: data.assigneeMemberId ?? null,
          reason: data.reason,
          relatedId: data.relatedId ?? null,
          details: data.details ?? null,
          dueDate: dateIn(data.dueDate)!,
          status: data.assigneeMemberId ? 'assigned' : 'pending',
          createdBy: actor.userId,
        },
        include,
      });
      await this.audit.record(tx, actor, {
        action: 'follow_up.create',
        entityType: 'follow_up',
        entityId: f.id,
        after: {
          unitId: f.unitId,
          memberId: f.memberId,
          assigneeMemberId: f.assigneeMemberId,
          reason: f.reason,
          relatedId: f.relatedId,
          dueDate: data.dueDate,
          status: f.status,
        },
      });
      return f;
    });
    if (created.assigneeMemberId) this.emitAssigned(actor, created);
    return this.toRow(actor, created, await this.today(actor));
  }

  private emitAssigned(actor: Actor, f: { id: string; assigneeMemberId: string | null }) {
    this.events.emit(EVENTS.followUpAssigned, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: f.id,
      assigneeMemberId: f.assigneeMemberId,
    });
  }

  /** Manager edits: assign or reassign, move the due date, change the details. */
  async update(actor: Actor, id: string, input: FollowUpUpdateInput) {
    const data = followUpUpdateSchema.parse(input);
    const f = await this.findVisible(actor, id);
    if (!this.canManage(actor, f.unit.path)) throw forbidden();
    if (f.status === 'completed')
      throw conflict('FOLLOW_UP_CLOSED', 'A completed follow-up cannot be changed');
    if (data.dueDate !== undefined) await this.assertNotPast(actor, data.dueDate);
    const reassigning =
      data.assigneeMemberId !== undefined && data.assigneeMemberId !== f.assigneeMemberId;
    if (reassigning) await this.assertAssignable(actor, f.unit.path, data.assigneeMemberId!);

    const patch: Prisma.FollowUpUncheckedUpdateManyInput = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    if (reassigning) {
      patch.assigneeMemberId = data.assigneeMemberId;
      before.assigneeMemberId = f.assigneeMemberId;
      after.assigneeMemberId = data.assigneeMemberId;
      if (f.status === 'pending') {
        patch.status = 'assigned';
        before.status = 'pending';
        after.status = 'assigned';
      }
    }
    if (data.dueDate !== undefined && data.dueDate !== dateOut(f.dueDate)) {
      patch.dueDate = dateIn(data.dueDate)!;
      before.dueDate = dateOut(f.dueDate);
      after.dueDate = data.dueDate;
    }
    if (data.details !== undefined && (data.details ?? null) !== f.details) {
      patch.details = data.details ?? null;
      before.details = f.details;
      after.details = data.details ?? null;
    }
    if (!Object.keys(patch).length) return this.toRow(actor, f, await this.today(actor));

    const updated = await this.db(actor).$transaction(async (tx) => {
      await this.compareAndSet(tx, id, f.status, patch);
      await this.audit.record(tx, actor, {
        action: 'follow_up.update',
        entityType: 'follow_up',
        entityId: id,
        before,
        after,
      });
      return tx.followUp.findUniqueOrThrow({ where: { id }, include });
    });
    if (reassigning) this.emitAssigned(actor, updated);
    return this.toRow(actor, updated, await this.today(actor));
  }

  private async compareAndSet(
    tx: Tx,
    id: string,
    status: FollowUpStatus,
    data: Prisma.FollowUpUncheckedUpdateManyInput,
  ) {
    const res = await tx.followUp.updateMany({ where: { id, status }, data });
    if (res.count !== 1)
      throw conflict('FOLLOW_UP_CHANGED_CONCURRENTLY', 'The follow-up was changed meanwhile');
  }

  /**
   * Record progress: the assignee (with follow_ups.update_assigned) or a manager of the unit.
   * Closing needs an outcome note; rescheduling needs a new date.
   */
  async progress(actor: Actor, id: string, input: FollowUpProgressInput) {
    const data = followUpProgressSchema.parse(input);
    const f = await this.findVisible(actor, id);
    const isAssignee =
      !!actor.memberId &&
      f.assigneeMemberId === actor.memberId &&
      can(actor, 'follow_ups.update_assigned');
    if (!isAssignee && !this.canManage(actor, f.unit.path)) throw forbidden();
    if (!FOLLOW_UP_TRANSITIONS[f.status].includes(data.status))
      throw conflict(
        'INVALID_TRANSITION',
        f.status === 'pending'
          ? 'Assign this follow-up first'
          : `A follow-up that is ${f.status.replace('_', ' ')} cannot become ${data.status.replace('_', ' ')}`,
      );
    if (data.dueDate) await this.assertNotPast(actor, data.dueDate);

    const closing = CLOSED.includes(data.status);
    const patch: Prisma.FollowUpUncheckedUpdateManyInput = {
      status: data.status,
      completedAt: closing ? new Date() : null,
      ...(data.dueDate ? { dueDate: dateIn(data.dueDate)! } : {}),
      ...(data.outcomeNote !== undefined ? { outcomeNote: data.outcomeNote ?? null } : {}),
    };
    const updated = await this.db(actor).$transaction(async (tx) => {
      await this.compareAndSet(tx, id, f.status, patch);
      // The note itself stays out of the audit log, which more people can read.
      await this.audit.record(tx, actor, {
        action: 'follow_up.progress',
        entityType: 'follow_up',
        entityId: id,
        before: { status: f.status, dueDate: dateOut(f.dueDate) },
        after: {
          status: data.status,
          dueDate: data.dueDate ?? dateOut(f.dueDate),
          outcomeNoteRecorded: data.outcomeNote !== undefined,
        },
      });
      return tx.followUp.findUniqueOrThrow({ where: { id }, include });
    });
    if (closing)
      this.events.emit(EVENTS.followUpClosed, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        entityId: id,
        status: data.status,
      });
    return this.toRow(actor, updated, await this.today(actor));
  }

  // ---------- suggestions ----------
  /**
   * Who might need a call: unpaid dues, unpaid breakfast tickets and members missing meetings,
   * minus those with an open follow-up for the same matter. Each source needs its own read
   * permission, so a manager only sees what they could look up anyway.
   */
  async suggestions(actor: Actor): Promise<FollowUpSuggestion[]> {
    const db = this.db(actor);
    const today = await this.today(actor);
    const open = await db.followUp.findMany({
      where: { status: { notIn: CLOSED } },
      select: { memberId: true, reason: true, relatedId: true },
    });
    const openRelated = new Set(open.map((o) => o.relatedId).filter(Boolean));
    const openAbsence = new Set(open.filter((o) => o.reason === 'absence').map((o) => o.memberId));
    const requireVerification = await this.settings.get(
      actor.tenantId!,
      'payments.require_verification',
    );
    const counted = (o: { amountPaidMinor: number; amountVerifiedMinor: number }) =>
      requireVerification ? o.amountVerifiedMinor : o.amountPaidMinor;
    const activeMember = { deletedAt: null, erasedAt: null, status: 'active' as const };
    const out: FollowUpSuggestion[] = [];

    if (can(actor, 'subscriptions.read')) {
      const subs = await db.memberSubscription.findMany({
        where: {
          status: { in: ['unpaid', 'partial'] },
          periodStart: { lte: dateIn(today)! },
          member: activeMember,
        },
        include: { member: true, plan: true },
        orderBy: [{ periodStart: 'asc' }, { member: { lastName: 'asc' } }],
        take: SUGGESTION_LIMIT + openRelated.size,
      });
      out.push(
        ...subs
          .filter((s) => !openRelated.has(s.id))
          .slice(0, SUGGESTION_LIMIT)
          .map((s) => ({
            reason: 'subscription' as const,
            member: person(s.member),
            relatedId: s.id,
            summary: `${s.plan.name} from ${dateOut(s.periodStart)}: ${formatMoney(
              s.amountDueMinor - counted(s),
            )} outstanding`,
          })),
      );
    }

    if (can(actor, 'breakfast.read')) {
      const tickets = await db.breakfastTicket.findMany({
        where: { status: { in: ['unpaid', 'partial'] }, member: activeMember },
        include: { member: true, event: { include: { meeting: true } } },
        orderBy: [{ event: { meeting: { meetingDate: 'desc' } } }, { member: { lastName: 'asc' } }],
        take: SUGGESTION_LIMIT + openRelated.size,
      });
      out.push(
        ...tickets
          .filter((t) => !openRelated.has(t.id))
          .slice(0, SUGGESTION_LIMIT)
          .map((t) => ({
            reason: 'breakfast_ticket' as const,
            member: person(t.member),
            relatedId: t.id,
            summary: `Breakfast on ${dateOut(t.event.meeting.meetingDate)}: ${formatMoney(
              t.amountDueMinor - counted(t),
            )} outstanding`,
          })),
      );
    }

    if (can(actor, 'analytics.attendance')) {
      const absent = await this.attendance.absentees(actor);
      out.push(
        ...absent.members
          .filter((m) => !openAbsence.has(m.id))
          .slice(0, SUGGESTION_LIMIT)
          .map((m) => ({
            reason: 'absence' as const,
            member: person(m),
            relatedId: null,
            summary: `Missed the last ${absent.consecutive} Monday meetings${
              m.lastAttended ? `; last came on ${m.lastAttended}` : ''
            }`,
          })),
      );
    }
    return out;
  }
}
