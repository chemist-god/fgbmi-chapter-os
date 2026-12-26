import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import {
  addDays,
  FinanceCategoryCreateInput,
  financeCategoryCreateSchema,
  FinanceCategoryRow,
  FinanceCategoryUpdateInput,
  financeCategoryUpdateSchema,
  FinanceCorrectionInput,
  financeCorrectionSchema,
  FinanceEntryCreateInput,
  financeEntryCreateSchema,
  FinanceEntryListQuery,
  FinanceEntryRow,
  FinanceSummary,
  FinanceSummaryQuery,
  FinanceTotals,
  NOT_A_BANK_BALANCE,
  Paginated,
  startOfDayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { AuditService } from '../audit/audit.service';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, paginate } from '../common/util';
import { FilesService, MAX_UPLOAD_BYTES } from '../files/files.service';
import { can, type Actor } from '../policy/policy';

const include = { category: true, correctedBy: { select: { id: true } } } as const;
type EntryWithRefs = Prisma.FinanceEntryGetPayload<{ include: typeof include }>;

const toCategory = (c: {
  id: string;
  name: string;
  direction: FinanceCategoryRow['direction'];
  active: boolean;
}): FinanceCategoryRow => ({ id: c.id, name: c.name, direction: c.direction, active: c.active });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Receipts: images or PDF, recognised by their first bytes rather than the file name. */
function sniffAttachment(b: Buffer): { contentType: string; extension: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { contentType: 'image/jpeg', extension: 'jpg' };
  if (
    b.length >= 8 &&
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return { contentType: 'image/png', extension: 'png' };
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-')
    return { contentType: 'application/pdf', extension: 'pdf' };
  return null;
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly files: FilesService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async userNames(actor: Actor, ids: (string | null)[]) {
    const userIds = [...new Set(ids.filter(Boolean))] as string[];
    if (!userIds.length) return new Map<string, string>();
    const members = await this.db(actor).member.findMany({ where: { userId: { in: userIds } } });
    return new Map(members.map((m) => [m.userId!, `${m.firstName} ${m.lastName}`]));
  }

  private async toRows(actor: Actor, entries: EntryWithRefs[]): Promise<FinanceEntryRow[]> {
    const names = await this.userNames(
      actor,
      entries.flatMap((e) => [e.recordedBy, e.verifiedBy]),
    );
    return entries.map((e) => ({
      id: e.id,
      direction: e.direction,
      category: { id: e.category.id, name: e.category.name },
      amountMinor: e.amountMinor,
      currency: e.currency,
      entryDate: dateOut(e.entryDate)!,
      description: e.description,
      reference: e.reference,
      hasAttachment: !!e.attachmentFileId,
      recordedBy: names.get(e.recordedBy) ?? 'Unknown user',
      recordedByUserId: e.recordedBy,
      verifiedAt: e.verifiedAt?.toISOString() ?? null,
      verifiedBy: e.verifiedBy ? (names.get(e.verifiedBy) ?? 'Unknown user') : null,
      voidedAt: e.voidedAt?.toISOString() ?? null,
      voidReason: e.voidReason,
      correctsEntryId: e.correctsEntryId,
      correctedByEntryId: e.correctedBy?.id ?? null,
      createdAt: e.createdAt.toISOString(),
    }));
  }

  private async toRow(actor: Actor, e: EntryWithRefs) {
    return (await this.toRows(actor, [e]))[0];
  }

  // ---------- categories ----------
  async categories(actor: Actor) {
    const rows = await this.db(actor).financeCategory.findMany({
      orderBy: [{ direction: 'asc' }, { active: 'desc' }, { name: 'asc' }],
    });
    return rows.map(toCategory);
  }

  private duplicateName(e: unknown) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
      return conflict('DUPLICATE_CATEGORY', 'A category with this name already exists');
    return e;
  }

  async createCategory(actor: Actor, input: FinanceCategoryCreateInput) {
    const data = financeCategoryCreateSchema.parse(input);
    try {
      return await this.db(actor).$transaction(async (tx) => {
        const c = await tx.financeCategory.create({
          data: { ...data, tenantId: actor.tenantId! },
        });
        await this.audit.record(tx, actor, {
          action: 'finance_category.create',
          entityType: 'finance_category',
          entityId: c.id,
          after: c,
        });
        return toCategory(c);
      });
    } catch (e) {
      throw this.duplicateName(e);
    }
  }

  async updateCategory(actor: Actor, id: string, input: FinanceCategoryUpdateInput) {
    const data = financeCategoryUpdateSchema.parse(input);
    const db = this.db(actor);
    const c = await db.financeCategory.findUnique({ where: { id } });
    if (!c) throw notFound('Category');
    try {
      return await db.$transaction(async (tx) => {
        const u = await tx.financeCategory.update({ where: { id }, data });
        await this.audit.record(tx, actor, {
          action: 'finance_category.update',
          entityType: 'finance_category',
          entityId: id,
          before: { name: c.name, active: c.active },
          after: { name: u.name, active: u.active },
        });
        return toCategory(u);
      });
    } catch (e) {
      throw this.duplicateName(e);
    }
  }

  private async activeCategory(actor: Actor, id: string) {
    const c = await this.db(actor).financeCategory.findUnique({ where: { id } });
    if (!c) throw badRequest('INVALID_CATEGORY', 'Choose a category of this chapter');
    if (!c.active) throw badRequest('INACTIVE_CATEGORY', 'This category is no longer in use');
    return c;
  }

  // ---------- entries ----------
  private entryWhere(actor: Actor, q: Omit<FinanceEntryListQuery, 'page' | 'pageSize'>) {
    const where: Prisma.FinanceEntryWhereInput = {
      direction: q.direction,
      categoryId: q.categoryId,
      entryDate:
        q.from || q.to
          ? {
              ...(q.from ? { gte: dateIn(q.from)! } : {}),
              ...(q.to ? { lte: dateIn(q.to)! } : {}),
            }
          : undefined,
      ...(q.verified === 'yes' ? { verifiedAt: { not: null } } : {}),
      ...(q.verified === 'no' ? { verifiedAt: null } : {}),
      ...(q.voided === 'only'
        ? { voidedAt: { not: null } }
        : q.voided === 'include'
          ? {}
          : { voidedAt: null }),
    };
    return where;
  }

  /** Totals of live (non-void) entries. */
  private async totals(actor: Actor, where: Prisma.FinanceEntryWhereInput): Promise<FinanceTotals> {
    const groups = await this.db(actor).financeEntry.groupBy({
      by: ['direction'],
      where: { ...where, voidedAt: null },
      _sum: { amountMinor: true },
    });
    const incomeMinor = groups.find((g) => g.direction === 'income')?._sum.amountMinor ?? 0;
    const expenseMinor = groups.find((g) => g.direction === 'expense')?._sum.amountMinor ?? 0;
    return { incomeMinor, expenseMinor, netMinor: incomeMinor - expenseMinor };
  }

  async list(
    actor: Actor,
    q: FinanceEntryListQuery,
  ): Promise<Paginated<FinanceEntryRow> & { totals: FinanceTotals; note: string }> {
    const where = this.entryWhere(actor, q);
    const db = this.db(actor);
    const [rows, total, totals] = await Promise.all([
      db.financeEntry.findMany({
        where,
        include,
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
        ...paginate(q.page, q.pageSize),
      }),
      db.financeEntry.count({ where }),
      this.totals(actor, where),
    ]);
    return {
      data: await this.toRows(actor, rows),
      meta: { page: q.page, pageSize: q.pageSize, total },
      totals,
      note: NOT_A_BANK_BALANCE,
    };
  }

  async get(actor: Actor, id: string) {
    const e = await this.db(actor).financeEntry.findUnique({ where: { id }, include });
    if (!e) throw notFound('Entry');
    return this.toRow(actor, e);
  }

  /** Record income or expense (Brief-2 scenario 10). Idempotent on `idempotencyKey`. */
  async record(actor: Actor, input: FinanceEntryCreateInput) {
    const data = financeEntryCreateSchema.parse(input);
    const db = this.db(actor);
    const existing = () =>
      db.financeEntry.findFirst({ where: { idempotencyKey: data.idempotencyKey }, include });
    if (data.idempotencyKey) {
      const e = await existing();
      if (e) return { status: 'existing' as const, entry: await this.toRow(actor, e) };
    }
    const category = await this.activeCategory(actor, data.categoryId);
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    let entry: EntryWithRefs;
    try {
      entry = await db.$transaction(async (tx) => {
        const e = await tx.financeEntry.create({
          data: {
            tenantId: actor.tenantId!,
            direction: category.direction,
            categoryId: category.id,
            amountMinor: data.amountMinor,
            currency: tenant.currency,
            entryDate: dateIn(data.entryDate)!,
            description: data.description,
            reference: data.reference ?? null,
            recordedBy: actor.userId,
            idempotencyKey: data.idempotencyKey ?? null,
          },
          include,
        });
        await this.audit.record(tx, actor, {
          action: 'finance_entry.record',
          entityType: 'finance_entry',
          entityId: e.id,
          after: e,
        });
        return e;
      });
    } catch (e) {
      if (
        data.idempotencyKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const found = await existing();
        if (found) return { status: 'existing' as const, entry: await this.toRow(actor, found) };
      }
      throw e;
    }
    this.events.emit(EVENTS.financeEntryRecorded, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: entry.id,
      direction: entry.direction,
      amountMinor: entry.amountMinor,
    });
    return { status: 'created' as const, entry: await this.toRow(actor, entry) };
  }

  async verify(actor: Actor, id: string) {
    const db = this.db(actor);
    const e = await db.financeEntry.findUnique({ where: { id } });
    if (!e) throw notFound('Entry');
    if (e.voidedAt) throw conflict('ALREADY_VOIDED', 'A voided entry cannot be verified');
    if (e.verifiedAt) throw conflict('ALREADY_VERIFIED', 'This entry is already verified');
    if (e.recordedBy === actor.userId)
      throw new AppError(
        403,
        'SELF_VERIFICATION',
        'Someone other than the person who recorded an entry must verify it',
      );
    const updated = await db.$transaction(async (tx) => {
      const res = await tx.financeEntry.updateMany({
        where: { id, verifiedAt: null, voidedAt: null },
        data: { verifiedAt: new Date(), verifiedBy: actor.userId },
      });
      if (res.count !== 1)
        throw conflict('ENTRY_CHANGED_CONCURRENTLY', 'The entry was changed meanwhile');
      await this.audit.record(tx, actor, {
        action: 'finance_entry.verify',
        entityType: 'finance_entry',
        entityId: id,
        after: { verifiedBy: actor.userId },
      });
      return tx.financeEntry.findUniqueOrThrow({ where: { id }, include });
    });
    return this.toRow(actor, updated);
  }

  private async voidIn(tx: Tx, id: string, actor: Actor, reason: string) {
    const res = await tx.financeEntry.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason },
    });
    if (res.count !== 1)
      throw conflict('ENTRY_CHANGED_CONCURRENTLY', 'The entry was changed meanwhile');
  }

  /**
   * Void a mistaken, unverified entry: its recorder, or someone who may correct entries.
   * A verified entry can only be corrected (DL-045).
   */
  async void(actor: Actor, id: string, reason: string) {
    const db = this.db(actor);
    const e = await db.financeEntry.findUnique({ where: { id } });
    if (!e) throw notFound('Entry');
    if (e.voidedAt) throw conflict('ALREADY_VOIDED', 'This entry is already voided');
    if (e.verifiedAt)
      throw conflict('ENTRY_VERIFIED', 'A verified entry cannot be voided; correct it instead');
    const own = e.recordedBy === actor.userId && can(actor, 'finance_entries.record');
    if (!own && !can(actor, 'finance_entries.correct')) throw forbidden();
    const updated = await db.$transaction(async (tx) => {
      await this.voidIn(tx, id, actor, reason);
      await this.audit.record(tx, actor, {
        action: 'finance_entry.void',
        entityType: 'finance_entry',
        entityId: id,
        after: { voidReason: reason },
      });
      return tx.financeEntry.findUniqueOrThrow({ where: { id }, include });
    });
    return this.toRow(actor, updated);
  }

  /**
   * Correct an entry (Brief-2 scenario 13): void it and record the replacement, linked, in one
   * transaction. The original stays visible as voided. The replacement starts unverified.
   */
  async correct(actor: Actor, id: string, input: FinanceCorrectionInput) {
    const data = financeCorrectionSchema.parse(input);
    const db = this.db(actor);
    const original = await db.financeEntry.findUnique({ where: { id } });
    if (!original) throw notFound('Entry');
    if (original.voidedAt)
      throw conflict('ALREADY_VOIDED', 'This entry was already voided or corrected');
    const category = await this.activeCategory(actor, data.replacement.categoryId);
    const r = data.replacement;
    let replacement: EntryWithRefs;
    try {
      replacement = await db.$transaction(async (tx) => {
        await this.voidIn(tx, id, actor, `Corrected: ${data.reason}`);
        const e = await tx.financeEntry.create({
          data: {
            tenantId: actor.tenantId!,
            direction: category.direction,
            categoryId: category.id,
            amountMinor: r.amountMinor,
            currency: original.currency,
            entryDate: dateIn(r.entryDate)!,
            description: r.description,
            reference: r.reference ?? null,
            recordedBy: actor.userId,
            // The receipt stays on the original, which remains visible through the link.
            correctsEntryId: id,
          },
          include,
        });
        await this.audit.record(tx, actor, {
          action: 'finance_entry.correct',
          entityType: 'finance_entry',
          entityId: id,
          before: {
            categoryId: original.categoryId,
            amountMinor: original.amountMinor,
            entryDate: dateOut(original.entryDate),
            description: original.description,
            reference: original.reference,
          },
          after: {
            replacementId: e.id,
            categoryId: e.categoryId,
            amountMinor: e.amountMinor,
            entryDate: r.entryDate,
            description: e.description,
            reference: e.reference,
            reason: data.reason,
          },
        });
        return e;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw conflict('ALREADY_CORRECTED', 'This entry was already corrected');
      throw e;
    }
    const [orig, repl] = await Promise.all([this.get(actor, id), this.toRow(actor, replacement)]);
    return { original: orig, replacement: repl };
  }

  // ---------- attachments ----------
  /** Attach a receipt (JPEG, PNG or PDF, up to 10 MB). Once attached it cannot be swapped. */
  async attach(actor: Actor, id: string, file: Express.Multer.File | undefined) {
    if (!file?.buffer?.length) throw badRequest('FILE_REQUIRED', 'Choose a file to upload');
    if (file.size > MAX_UPLOAD_BYTES)
      throw badRequest('FILE_TOO_LARGE', 'Files can be up to 10 MB');
    const kind = sniffAttachment(file.buffer);
    if (!kind)
      throw badRequest('UNSUPPORTED_FILE', 'Attach a photo (JPEG or PNG) or a PDF of the receipt');
    const db = this.db(actor);
    const e = await db.financeEntry.findUnique({ where: { id } });
    if (!e) throw notFound('Entry');
    if (e.attachmentFileId)
      throw conflict('ATTACHMENT_EXISTS', 'This entry already has a receipt attached');
    if (e.voidedAt) throw conflict('ALREADY_VOIDED', 'This entry was voided');
    if (e.recordedBy !== actor.userId && !can(actor, 'finance_entries.correct')) throw forbidden();
    let key: string | undefined;
    try {
      const updated = await db.$transaction(async (tx) => {
        const stored = await this.files.create(tx, {
          tenantId: actor.tenantId!,
          purpose: 'finance_attachment',
          body: file.buffer,
          contentType: kind.contentType,
          extension: kind.extension,
          createdBy: actor.userId,
        });
        key = stored.storageKey;
        const res = await tx.financeEntry.updateMany({
          where: { id, attachmentFileId: null },
          data: { attachmentFileId: stored.id },
        });
        if (res.count !== 1)
          throw conflict('ATTACHMENT_EXISTS', 'This entry already has a receipt attached');
        await this.audit.record(tx, actor, {
          action: 'finance_entry.attach',
          entityType: 'finance_entry',
          entityId: id,
          after: { fileId: stored.id, contentType: kind.contentType, sizeBytes: file.size },
        });
        return tx.financeEntry.findUniqueOrThrow({ where: { id }, include });
      });
      return this.toRow(actor, updated);
    } catch (err) {
      if (key) await this.files.discard(key);
      throw err;
    }
  }

  async attachment(actor: Actor, id: string) {
    const e = await this.db(actor).financeEntry.findUnique({
      where: { id },
      include: { attachment: true },
    });
    if (!e?.attachment) throw notFound('Attachment');
    return this.files.streamable(e.attachment);
  }

  // ---------- summary ----------
  /**
   * Recorded income and expense by month or category over a date range, with the dues and
   * ticket payments recorded in the same period beside them for reconciliation (DL-044).
   */
  async summary(actor: Actor, q: FinanceSummaryQuery): Promise<FinanceSummary> {
    if (q.from > q.to) throw badRequest('INVALID_RANGE', '`from` must not be after `to`');
    const db = this.db(actor);
    const where: Prisma.FinanceEntryWhereInput = {
      voidedAt: null,
      entryDate: { gte: dateIn(q.from)!, lte: dateIn(q.to)! },
    };
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const paidAt = {
      gte: startOfDayInZone(q.from, tenant.timezone),
      lt: startOfDayInZone(addDays(q.to, 1), tenant.timezone),
    };
    const [totals, dues, tickets] = await Promise.all([
      this.totals(actor, where),
      db.subscriptionPayment.aggregate({
        where: { voidedAt: null, paidAt },
        _sum: { amountMinor: true },
      }),
      db.ticketPayment.aggregate({
        where: { voidedAt: null, paidAt },
        _sum: { amountMinor: true },
      }),
    ]);

    let rows: FinanceSummary['rows'];
    if (q.groupBy === 'category') {
      const [groups, cats] = await Promise.all([
        db.financeEntry.groupBy({
          by: ['categoryId', 'direction'],
          where,
          _sum: { amountMinor: true },
        }),
        db.financeCategory.findMany(),
      ]);
      const name = new Map(cats.map((c) => [c.id, c.name]));
      rows = groups
        .map((g) => {
          const amount = g._sum.amountMinor ?? 0;
          const income = g.direction === 'income' ? amount : 0;
          const expense = g.direction === 'expense' ? amount : 0;
          return {
            key: g.categoryId,
            label: name.get(g.categoryId) ?? 'Unknown',
            direction: g.direction,
            incomeMinor: income,
            expenseMinor: expense,
            netMinor: income - expense,
          };
        })
        .sort(
          (a, b) =>
            a.direction!.localeCompare(b.direction!) ||
            b.incomeMinor + b.expenseMinor - (a.incomeMinor + a.expenseMinor),
        );
    } else {
      const months = await db.$queryRaw<
        { month: string; direction: 'income' | 'expense'; total: bigint }[]
      >`
        SELECT to_char(entry_date, 'YYYY-MM') AS month, direction::text AS direction,
               SUM(amount_minor)::bigint AS total
        FROM finance_entries
        WHERE tenant_id = ${actor.tenantId}::uuid AND voided_at IS NULL
          AND entry_date BETWEEN ${dateIn(q.from)} AND ${dateIn(q.to)}
        GROUP BY 1, 2`;
      // Every month in the range, empty ones included, so a chart has no gaps.
      rows = [];
      for (let m = q.from.slice(0, 7); m <= q.to.slice(0, 7);) {
        const income = Number(
          months.find((r) => r.month === m && r.direction === 'income')?.total ?? 0,
        );
        const expense = Number(
          months.find((r) => r.month === m && r.direction === 'expense')?.total ?? 0,
        );
        const [y, mo] = m.split('-').map(Number);
        rows.push({
          key: m,
          label: `${MONTHS[mo - 1]} ${y}`,
          incomeMinor: income,
          expenseMinor: expense,
          netMinor: income - expense,
        });
        m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
      }
    }
    return {
      from: q.from,
      to: q.to,
      groupBy: q.groupBy,
      rows,
      totals,
      receipts: {
        duesMinor: dues._sum.amountMinor ?? 0,
        ticketsMinor: tickets._sum.amountMinor ?? 0,
      },
      note: NOT_A_BANK_BALANCE,
    };
  }
}
