import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Import, Prisma } from '@prisma/client';
import {
  ImportCommitInput,
  ImportMappingInput,
  ImportPreviewRow,
  ImportSummary,
  MemberImportField,
  PaginationQuery,
  todayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { nextMemberNumber } from '../common/counters';
import { dateIn, paginate, sha256 } from '../common/util';
import type { Actor } from '../policy/policy';
import { recordStatusChange } from '../members/members.service';
import { parseSpreadsheet } from './parse';
import { NormalisedMember, normaliseMemberRow, suggestMapping } from './member-rows';

type Mapping = Partial<Record<MemberImportField, string | null>>;

@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async summary(actor: Actor, imp: Import): Promise<ImportSummary> {
    const groups = await this.db(actor).importRow.groupBy({
      by: ['outcome'],
      where: { importId: imp.id },
      _count: { _all: true },
    });
    const count = (o: string) => groups.find((g) => g.outcome === o)?._count._all ?? 0;
    const duplicateOf = await this.db(actor).import.findFirst({
      where: {
        kind: imp.kind,
        fileSha256: imp.fileSha256,
        status: 'committed',
        id: { not: imp.id },
      },
    });
    return {
      id: imp.id,
      kind: imp.kind,
      fileName: imp.fileName,
      status: imp.status,
      headers: imp.headers as string[],
      mapping: imp.columnMapping as Record<string, string | null>,
      rowsTotal: imp.rowsTotal,
      counts: {
        new: count('new'),
        duplicate: count('duplicate'),
        error: count('error'),
        committed: imp.rowsCommitted,
      },
      duplicateOfImportId: duplicateOf?.id ?? null,
      createdAt: imp.createdAt.toISOString(),
    };
  }

  private async getImport(actor: Actor, id: string) {
    const imp = await this.db(actor).import.findUnique({ where: { id } });
    if (!imp) throw notFound('Import');
    return imp;
  }

  async list(actor: Actor) {
    const imports = await this.db(actor).import.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return Promise.all(imports.map((i) => this.summary(actor, i)));
  }

  async get(actor: Actor, id: string) {
    return this.summary(actor, await this.getImport(actor, id));
  }

  /** Step 1: upload. Parses the file, stores raw rows and proposes a column mapping. */
  async upload(
    actor: Actor,
    kind: string,
    file: { originalname: string; buffer: Buffer } | undefined,
  ) {
    if (kind !== 'members')
      throw badRequest('UNSUPPORTED_KIND', 'Only member imports are available in this release');
    if (!file) throw badRequest('NO_FILE', 'Attach a .csv or .xlsx file');
    const sheet = await parseSpreadsheet(file.originalname, file.buffer);
    const mapping = suggestMapping(sheet.headers);
    const imp = await this.db(actor).$transaction(
      async (tx) => {
        const created = await tx.import.create({
          data: {
            tenantId: actor.tenantId!,
            kind,
            fileName: file.originalname.slice(0, 200),
            fileSha256: sha256(file.buffer),
            headers: sheet.headers,
            columnMapping: mapping,
            rowsTotal: sheet.rows.length,
            runBy: actor.userId,
          },
        });
        await tx.importRow.createMany({
          data: sheet.rows.map((raw, i) => ({
            tenantId: actor.tenantId!,
            importId: created.id,
            rowNumber: i + 1,
            raw,
          })),
        });
        return created;
      },
      { timeout: 60_000 },
    );
    // Run validation straight away with the suggested mapping, so the user sees a preview.
    return this.applyMapping(actor, imp.id, { mapping });
  }

  /** Step 2: apply the column mapping, validate every row and detect duplicates. */
  async applyMapping(actor: Actor, id: string, input: ImportMappingInput) {
    const imp = await this.getImport(actor, id);
    if (imp.status === 'committed' || imp.status === 'reverted') {
      throw conflict('IMPORT_CLOSED', `This import is already ${imp.status}`);
    }
    const headers = imp.headers as string[];
    const mapping: Mapping = {};
    for (const [field, col] of Object.entries(input.mapping)) {
      if (!col) continue;
      if (!headers.includes(col))
        throw badRequest('INVALID_MAPPING', `Column "${col}" is not in the file`);
      mapping[field as MemberImportField] = col;
    }

    const db = this.db(actor);
    const rows = await db.importRow.findMany({
      where: { importId: id },
      orderBy: { rowNumber: 'asc' },
    });
    const existing = await db.member.findMany({
      where: { deletedAt: null },
      select: { phone: true, email: true, firstName: true, lastName: true, memberNumber: true },
    });
    const byPhone = new Map(existing.filter((m) => m.phone).map((m) => [m.phone!, m.memberNumber]));
    const byEmail = new Map(existing.filter((m) => m.email).map((m) => [m.email!, m]));
    const byNumber = new Set(existing.map((m) => m.memberNumber.toLowerCase()));
    const nameKey = (first: string, last: string) => `${first} ${last}`.toLowerCase();
    const byName = new Map(existing.map((m) => [nameKey(m.firstName, m.lastName), m.memberNumber]));
    const seenPhones = new Map<string, number>();
    const seenNumbers = new Map<string, number>();

    const updates = rows.map((row) => {
      const {
        normalised: n,
        errors,
        warnings,
      } = normaliseMemberRow(row.raw as Record<string, string>, mapping);
      const duplicateReasons: string[] = [];
      if (n) {
        if (n.phone && byPhone.has(n.phone))
          duplicateReasons.push(`Same phone as existing member ${byPhone.get(n.phone)}`);
        const sameEmail = n.email ? byEmail.get(n.email) : undefined;
        if (sameEmail && sameEmail.lastName.toLowerCase() === n.lastName.toLowerCase()) {
          duplicateReasons.push(
            `Same email and surname as existing member ${sameEmail.memberNumber}`,
          );
        }
        if (n.memberNumber && byNumber.has(n.memberNumber.toLowerCase())) {
          duplicateReasons.push(`Member number ${n.memberNumber} already exists`);
        }
        // Without a phone, fall back to an exact name match (a weaker signal, flagged for review).
        const sameName = byName.get(nameKey(n.firstName, n.lastName));
        if (!n.phone && sameName && !duplicateReasons.length) {
          duplicateReasons.push(`Same name as existing member ${sameName} (no phone to confirm)`);
        }
        if (n.phone && seenPhones.has(n.phone))
          duplicateReasons.push(`Same phone as row ${seenPhones.get(n.phone)} in this file`);
        if (n.memberNumber && seenNumbers.has(n.memberNumber.toLowerCase())) {
          errors.push(
            `Member number ${n.memberNumber} repeats row ${seenNumbers.get(n.memberNumber.toLowerCase())}`,
          );
        }
        if (n.phone && !seenPhones.has(n.phone)) seenPhones.set(n.phone, row.rowNumber);
        if (n.memberNumber) seenNumbers.set(n.memberNumber.toLowerCase(), row.rowNumber);
      }
      const outcome = errors.length ? 'error' : duplicateReasons.length ? 'duplicate' : 'new';
      return {
        id: row.id,
        outcome,
        normalised: n && !errors.length ? (n as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        issues: [...errors, ...duplicateReasons, ...warnings.map((w) => `Warning: ${w}`)],
      };
    });

    await db.$transaction(
      async (tx) => {
        for (const u of updates) {
          await tx.importRow.update({
            where: { id: u.id },
            data: { outcome: u.outcome, normalised: u.normalised, issues: u.issues },
          });
        }
        await tx.import.update({
          where: { id },
          data: {
            columnMapping: mapping,
            status: 'previewed',
            rowsFailed: updates.filter((u) => u.outcome === 'error').length,
          },
        });
      },
      { timeout: 60_000 },
    );
    return this.get(actor, id);
  }

  async preview(actor: Actor, id: string, q: PaginationQuery & { outcome?: string }) {
    await this.getImport(actor, id);
    const where = { importId: id, ...(q.outcome ? { outcome: q.outcome } : {}) };
    const [rows, total] = await Promise.all([
      this.db(actor).importRow.findMany({
        where,
        orderBy: { rowNumber: 'asc' },
        ...paginate(q.page, q.pageSize),
      }),
      this.db(actor).importRow.count({ where }),
    ]);
    const data: ImportPreviewRow[] = rows.map((r) => ({
      rowNumber: r.rowNumber,
      outcome: (r.outcome ?? 'error') as ImportPreviewRow['outcome'],
      issues: r.issues as string[],
      normalised: r.normalised as Record<string, unknown> | null,
      raw: r.raw as Record<string, unknown>,
    }));
    return { data, meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  /** Step 3: commit new rows (and any duplicates the user explicitly included). */
  async commit(actor: Actor, id: string, input: ImportCommitInput) {
    const imp = await this.getImport(actor, id);
    if (imp.status !== 'previewed')
      throw conflict('IMPORT_NOT_READY', `Cannot commit an import that is ${imp.status}`);
    const include = new Set(input.includeDuplicateRows ?? []);
    const db = this.db(actor);
    const rows = await db.importRow.findMany({
      where: {
        importId: id,
        OR: [{ outcome: 'new' }, { outcome: 'duplicate', rowNumber: { in: [...include] } }],
      },
      orderBy: { rowNumber: 'asc' },
    });
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });

    const committed = await db.$transaction(
      async (tx) => {
        // Claim the import first so two concurrent commits cannot both insert.
        const claim = await tx.import.updateMany({
          where: { id, status: 'previewed' },
          data: { status: 'committed', committedAt: new Date() },
        });
        if (claim.count === 0)
          throw conflict('IMPORT_NOT_READY', 'This import was already committed');
        let count = 0;
        const committedOn = dateIn(todayInZone(tenant.timezone))!;
        for (const row of rows) {
          const n = row.normalised as unknown as NormalisedMember;
          let memberNumber = n.memberNumber;
          if (memberNumber) {
            const taken = await tx.member.findFirst({ where: { memberNumber } });
            if (taken) memberNumber = null;
          }
          memberNumber ??= await nextMemberNumber(tx, tenant.id, tenant.memberNumberPrefix);
          const member = await tx.member.create({
            data: {
              tenantId: tenant.id,
              memberNumber,
              firstName: n.firstName,
              middleName: n.middleName,
              lastName: n.lastName,
              gender: n.gender,
              dob: dateIn(n.dob),
              phone: n.phone,
              email: n.email,
              profession: n.profession,
              professionalCategory: n.professionalCategory ?? null,
              employer: n.employer,
              residentialAddress: n.residentialAddress ?? null,
              joinDate: dateIn(n.joinDate),
              status: n.status,
              importId: id,
            },
          });
          await recordStatusChange(tx, {
            tenantId: tenant.id,
            memberId: member.id,
            fromStatus: null,
            toStatus: member.status,
            effectiveDate: member.joinDate ?? committedOn,
            reason: `Imported from ${imp.fileName}`,
            changedBy: actor.userId,
          });
          await tx.importRow.update({
            where: { id: row.id },
            data: { createdEntityId: member.id },
          });
          count++;
        }
        await tx.import.update({ where: { id }, data: { rowsCommitted: count } });
        await this.audit.record(tx, actor, {
          action: 'import.commit',
          entityType: 'import',
          entityId: id,
          after: { kind: imp.kind, fileName: imp.fileName, rowsCommitted: count },
        });
        return count;
      },
      { timeout: 120_000 },
    );
    this.events.emit(EVENTS.importCommitted, {
      tenantId: tenant.id,
      actorUserId: actor.userId,
      entityId: id,
      rows: committed,
    });
    return this.get(actor, id);
  }

  /**
   * Undo a committed import. Allowed only while none of the imported members has attendance,
   * payments, cards or roles; otherwise returns the blocking members so they can be fixed first.
   */
  async revert(actor: Actor, id: string) {
    const imp = await this.getImport(actor, id);
    if (imp.status !== 'committed')
      throw conflict('IMPORT_NOT_COMMITTED', 'Only committed imports can be reverted');
    const db = this.db(actor);
    const members = await db.member.findMany({
      where: { importId: id },
      include: {
        _count: {
          select: {
            attendance: true,
            cards: true,
            assignments: true,
            ledUnits: true,
            tickets: true,
            followUps: true,
            followUpsDue: true,
            tasks: true,
          },
        },
        subscriptions: { include: { _count: { select: { payments: true } } } },
      },
    });
    const blocked = members
      .map((m) => {
        const reasons: string[] = [];
        if (m._count.attendance) reasons.push(`${m._count.attendance} attendance record(s)`);
        if (m._count.cards) reasons.push('membership card');
        if (m.photoFileId) reasons.push('photo');
        if (m._count.tickets) reasons.push(`${m._count.tickets} breakfast ticket(s)`);
        if (m._count.followUps || m._count.followUpsDue) reasons.push('follow-ups');
        if (m._count.tasks) reasons.push('task assignments');
        if (m._count.assignments || m._count.ledUnits) reasons.push('role assignment or unit lead');
        if (m.subscriptions.some((s) => s._count.payments > 0))
          reasons.push('subscription payments');
        if (m.userId) reasons.push('has a login');
        return reasons.length ? { memberId: m.id, memberNumber: m.memberNumber, reasons } : null;
      })
      .filter(Boolean);
    if (blocked.length) {
      throw conflict(
        'REVERT_BLOCKED',
        'Some imported members already have linked records',
        blocked,
      );
    }
    const ids = members.map((m) => m.id);
    await db.$transaction(
      async (tx) => {
        // No linked records exist (checked above), so removing the rows loses nothing;
        // the audit log keeps the record of what was imported and reverted.
        await tx.memberSubscription.deleteMany({ where: { memberId: { in: ids } } });
        await tx.invitation.deleteMany({ where: { memberId: { in: ids } } });
        await tx.importRow.updateMany({ where: { importId: id }, data: { createdEntityId: null } });
        await tx.member.deleteMany({ where: { id: { in: ids } } });
        await tx.import.update({
          where: { id },
          data: { status: 'reverted', revertedAt: new Date() },
        });
        await this.audit.record(tx, actor, {
          action: 'import.revert',
          entityType: 'import',
          entityId: id,
          after: { membersRemoved: ids.length },
        });
      },
      { timeout: 60_000 },
    );
    return this.get(actor, id);
  }
}
