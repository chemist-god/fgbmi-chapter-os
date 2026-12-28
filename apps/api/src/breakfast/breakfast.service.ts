import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, TicketPayment } from '@prisma/client';
import {
  BreakfastEventCreateInput,
  breakfastEventCreateSchema,
  BreakfastEventRow,
  BreakfastEventUpdateInput,
  breakfastEventUpdateSchema,
  BreakfastListQuery,
  deriveTicketStatus,
  Paginated,
  paymentCreateSchema,
  PaymentCreateInput,
  PaymentRow,
  RegistrationCreateInput,
  registrationCreateSchema,
  RegistrationListQuery,
  TicketRow,
  TicketTypeCreateInput,
  ticketTypeCreateSchema,
  TicketTypeRow,
  TicketTypeUpdateInput,
  ticketTypeUpdateSchema,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { AuditService } from '../audit/audit.service';
import { AppError, badRequest, conflict, notFound } from '../common/errors';
import { SettingsService } from '../settings/settings.service';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, diff, paginate } from '../common/util';
import type { Actor } from '../policy/policy';
import { memberSearchWhere } from '../members/members.service';

const toPayment = (p: TicketPayment): PaymentRow => ({
  id: p.id,
  amountMinor: p.amountMinor,
  method: p.method,
  reference: p.reference,
  paidAt: p.paidAt.toISOString(),
  recordedBy: p.recordedBy,
  voidedAt: p.voidedAt?.toISOString() ?? null,
  voidReason: p.voidReason,
  verifiedAt: p.verifiedAt?.toISOString() ?? null,
  verifiedBy: p.verifiedBy,
});

const toType = (t: {
  id: string;
  name: string;
  priceMinor: number;
  active: boolean;
}): TicketTypeRow => ({ id: t.id, name: t.name, priceMinor: t.priceMinor, active: t.active });

const ticketInclude = { member: true, ticketType: true } as const;
type TicketWithRefs = Prisma.BreakfastTicketGetPayload<{ include: typeof ticketInclude }>;

/** Statuses on the "not yet paid" list: nothing or part counted, and not merely awaiting verification. */
const NOT_PAID = ['unpaid', 'partial'] as const;

@Injectable()
export class BreakfastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly settings: SettingsService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private toTicket(t: TicketWithRefs, requireVerification: boolean): TicketRow {
    const counted = requireVerification ? t.amountVerifiedMinor : t.amountPaidMinor;
    return {
      id: t.id,
      eventId: t.breakfastEventId,
      member: {
        id: t.member.id,
        memberNumber: t.member.memberNumber,
        firstName: t.member.firstName,
        lastName: t.member.lastName,
        phone: t.member.phone,
      },
      ticketType: { id: t.ticketType.id, name: t.ticketType.name },
      amountDueMinor: t.amountDueMinor,
      amountPaidMinor: t.amountPaidMinor,
      amountVerifiedMinor: t.amountVerifiedMinor,
      outstandingMinor: t.status === 'cancelled' ? 0 : Math.max(0, t.amountDueMinor - counted),
      status: t.status,
      cancelReason: t.cancelReason,
      createdAt: t.createdAt.toISOString(),
    };
  }

  private requireVerification(actor: Actor) {
    return this.settings.get(actor.tenantId!, 'payments.require_verification');
  }

  // ---------- events ----------
  private async eventRows(actor: Actor, ids: string[]): Promise<BreakfastEventRow[]> {
    if (!ids.length) return [];
    const db = this.db(actor);
    const [events, groups] = await Promise.all([
      db.breakfastEvent.findMany({
        where: { id: { in: ids } },
        include: { meeting: true, ticketTypes: { orderBy: [{ active: 'desc' }, { name: 'asc' }] } },
      }),
      db.breakfastTicket.groupBy({
        by: ['breakfastEventId', 'status'],
        where: { breakfastEventId: { in: ids } },
        _count: { _all: true },
        _sum: { amountDueMinor: true, amountPaidMinor: true, amountVerifiedMinor: true },
      }),
    ]);
    const byId = new Map(events.map((e) => [e.id, e]));
    return ids
      .map((id) => byId.get(id))
      .filter((e): e is NonNullable<typeof e> => !!e)
      .map((e) => {
        const counts = { tickets: 0, paid: 0, notPaid: 0, cancelled: 0 };
        const totals = { dueMinor: 0, paidMinor: 0, verifiedMinor: 0 };
        for (const g of groups.filter((g) => g.breakfastEventId === e.id)) {
          const n = g._count._all;
          if (g.status === 'cancelled') {
            counts.cancelled += n;
            continue;
          }
          counts.tickets += n;
          if (g.status === 'paid') counts.paid += n;
          else counts.notPaid += n;
          totals.dueMinor += g._sum.amountDueMinor ?? 0;
          totals.paidMinor += g._sum.amountPaidMinor ?? 0;
          totals.verifiedMinor += g._sum.amountVerifiedMinor ?? 0;
        }
        return {
          id: e.id,
          meeting: {
            id: e.meeting.id,
            meetingDate: dateOut(e.meeting.meetingDate)!,
            theme: e.meeting.theme,
            speakerName: e.meeting.speakerName,
            venue: e.meeting.venue,
          },
          salesCloseAt: e.salesCloseAt?.toISOString() ?? null,
          notes: e.notes,
          ticketTypes: e.ticketTypes.map(toType),
          counts,
          totals,
        };
      });
  }

  async list(actor: Actor, q: BreakfastListQuery): Promise<Paginated<BreakfastEventRow>> {
    const where: Prisma.BreakfastEventWhereInput = {
      meeting: {
        meetingDate: {
          ...(q.from ? { gte: dateIn(q.from)! } : {}),
          ...(q.to ? { lte: dateIn(q.to)! } : {}),
        },
      },
    };
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.breakfastEvent.findMany({
        where,
        select: { id: true },
        orderBy: { meeting: { meetingDate: 'desc' } },
        ...paginate(q.page, q.pageSize),
      }),
      db.breakfastEvent.count({ where }),
    ]);
    return {
      data: await this.eventRows(
        actor,
        rows.map((r) => r.id),
      ),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async get(actor: Actor, id: string): Promise<BreakfastEventRow> {
    const [row] = await this.eventRows(actor, [id]);
    if (!row) throw notFound('Breakfast event');
    return row;
  }

  /** Open ticket sales for a breakfast meeting, with a "Standard" ticket type (Q18 default). */
  async create(actor: Actor, input: BreakfastEventCreateInput) {
    const data = breakfastEventCreateSchema.parse(input);
    const db = this.db(actor);
    const meeting = await db.meeting.findUnique({
      where: { id: data.meetingId },
      include: { breakfastEvent: true },
    });
    if (!meeting) throw notFound('Meeting');
    if (meeting.type !== 'breakfast')
      throw badRequest(
        'NOT_A_BREAKFAST_MEETING',
        'Tickets can only be sold for a breakfast meeting',
      );
    if (meeting.status === 'cancelled')
      throw conflict('MEETING_CANCELLED', 'This meeting was cancelled');
    if (meeting.breakfastEvent)
      throw conflict('BREAKFAST_EXISTS', 'Ticket sales already exist for this meeting', {
        id: meeting.breakfastEvent.id,
      });
    let id: string;
    try {
      id = await db.$transaction(async (tx) => {
        const event = await tx.breakfastEvent.create({
          data: {
            tenantId: actor.tenantId!,
            meetingId: meeting.id,
            salesCloseAt: data.salesCloseAt ? new Date(data.salesCloseAt) : null,
            notes: data.notes ?? null,
          },
        });
        const type = await tx.ticketType.create({
          data: {
            tenantId: actor.tenantId!,
            breakfastEventId: event.id,
            name: 'Standard',
            priceMinor: data.standardPriceMinor,
          },
        });
        await this.audit.record(tx, actor, {
          action: 'breakfast.create',
          entityType: 'breakfast_event',
          entityId: event.id,
          after: { ...event, standardType: type },
        });
        return event.id;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw conflict('BREAKFAST_EXISTS', 'Ticket sales already exist for this meeting');
      throw e;
    }
    return this.get(actor, id);
  }

  async update(actor: Actor, id: string, input: BreakfastEventUpdateInput) {
    const data = breakfastEventUpdateSchema.parse(input);
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({ where: { id } });
    if (!event) throw notFound('Breakfast event');
    const patch: Prisma.BreakfastEventUpdateInput = {};
    if (data.salesCloseAt !== undefined)
      patch.salesCloseAt = data.salesCloseAt ? new Date(data.salesCloseAt) : null;
    if (data.notes !== undefined) patch.notes = data.notes ?? null;
    await db.$transaction(async (tx) => {
      await tx.breakfastEvent.update({ where: { id }, data: patch });
      const d = diff(event, patch as Record<string, unknown>);
      if (d.changed)
        await this.audit.record(tx, actor, {
          action: 'breakfast.update',
          entityType: 'breakfast_event',
          entityId: id,
          ...d,
        });
    });
    return this.get(actor, id);
  }

  // ---------- ticket types ----------
  async ticketTypes(actor: Actor, eventId: string) {
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({ where: { id: eventId } });
    if (!event) throw notFound('Breakfast event');
    const types = await db.ticketType.findMany({
      where: { breakfastEventId: eventId },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return types.map(toType);
  }

  async createTicketType(actor: Actor, eventId: string, input: TicketTypeCreateInput) {
    const data = ticketTypeCreateSchema.parse(input);
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({ where: { id: eventId } });
    if (!event) throw notFound('Breakfast event');
    try {
      return await db.$transaction(async (tx) => {
        const type = await tx.ticketType.create({
          data: { ...data, tenantId: actor.tenantId!, breakfastEventId: eventId },
        });
        await this.audit.record(tx, actor, {
          action: 'ticket_type.create',
          entityType: 'ticket_type',
          entityId: type.id,
          after: type,
        });
        return toType(type);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw conflict(
          'DUPLICATE_TICKET_TYPE',
          'This event already has a ticket type of that name',
        );
      throw e;
    }
  }

  /** A price change applies to new tickets only: existing tickets keep the price they copied. */
  async updateTicketType(actor: Actor, id: string, input: TicketTypeUpdateInput) {
    const data = ticketTypeUpdateSchema.parse(input);
    const db = this.db(actor);
    const type = await db.ticketType.findUnique({ where: { id } });
    if (!type) throw notFound('Ticket type');
    try {
      return await db.$transaction(async (tx) => {
        const updated = await tx.ticketType.update({ where: { id }, data });
        const d = diff(type, data);
        if (d.changed)
          await this.audit.record(tx, actor, {
            action: 'ticket_type.update',
            entityType: 'ticket_type',
            entityId: id,
            ...d,
          });
        return toType(updated);
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw conflict(
          'DUPLICATE_TICKET_TYPE',
          'This event already has a ticket type of that name',
        );
      throw e;
    }
  }

  // ---------- tickets ----------
  async registrations(actor: Actor, eventId: string, q: RegistrationListQuery) {
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({ where: { id: eventId } });
    if (!event) throw notFound('Breakfast event');
    const [rows, requireVerification] = await Promise.all([
      db.breakfastTicket.findMany({
        where: {
          breakfastEventId: eventId,
          status: q.status,
          member: { deletedAt: null, ...memberSearchWhere(q.search) },
        },
        include: ticketInclude,
        orderBy: [{ member: { lastName: 'asc' } }, { member: { firstName: 'asc' } }],
      }),
      this.requireVerification(actor),
    ]);
    return rows.map((r) => this.toTicket(r, requireVerification));
  }

  /** The "not yet paid" list for chasing before the breakfast: largest balance first. */
  async unpaid(actor: Actor, eventId: string) {
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({ where: { id: eventId } });
    if (!event) throw notFound('Breakfast event');
    const [rows, requireVerification] = await Promise.all([
      db.breakfastTicket.findMany({
        where: {
          breakfastEventId: eventId,
          status: { in: [...NOT_PAID] },
          member: { deletedAt: null },
        },
        include: ticketInclude,
      }),
      this.requireVerification(actor),
    ]);
    return rows
      .map((r) => this.toTicket(r, requireVerification))
      .sort(
        (a, b) =>
          b.outstandingMinor - a.outstandingMinor ||
          a.member.lastName.localeCompare(b.member.lastName),
      );
  }

  async ticket(actor: Actor, id: string) {
    const db = this.db(actor);
    const [t, requireVerification] = await Promise.all([
      db.breakfastTicket.findUnique({
        where: { id },
        include: { ...ticketInclude, payments: { orderBy: { paidAt: 'desc' } } },
      }),
      this.requireVerification(actor),
    ]);
    if (!t) throw notFound('Ticket');
    return { ...this.toTicket(t, requireVerification), payments: t.payments.map(toPayment) };
  }

  /** Tickets for one member across events (member profile). */
  async forMember(actor: Actor, memberId: string) {
    const db = this.db(actor);
    const [rows, requireVerification] = await Promise.all([
      db.breakfastTicket.findMany({
        where: { memberId },
        include: { ...ticketInclude, event: { include: { meeting: true } } },
        orderBy: { event: { meeting: { meetingDate: 'desc' } } },
      }),
      this.requireVerification(actor),
    ]);
    return rows.map((r) => ({
      ...this.toTicket(r, requireVerification),
      meetingDate: dateOut(r.event.meeting.meetingDate)!,
    }));
  }

  /**
   * Register a member for a breakfast (Brief-2 scenario 5). One ticket per member and event:
   * a second registration is 409, except that a cancelled ticket is reinstated.
   */
  async register(actor: Actor, eventId: string, input: RegistrationCreateInput) {
    const data = registrationCreateSchema.parse(input);
    const db = this.db(actor);
    const event = await db.breakfastEvent.findUnique({
      where: { id: eventId },
      include: { meeting: true, ticketTypes: { where: { active: true } } },
    });
    if (!event) throw notFound('Breakfast event');
    if (event.meeting.status === 'cancelled')
      throw conflict('MEETING_CANCELLED', 'This meeting was cancelled');
    if (event.salesCloseAt && event.salesCloseAt <= new Date())
      throw conflict('SALES_CLOSED', 'Ticket sales for this breakfast have closed');

    let type = data.ticketTypeId
      ? event.ticketTypes.find((t) => t.id === data.ticketTypeId)
      : event.ticketTypes.length === 1
        ? event.ticketTypes[0]
        : undefined;
    if (!type)
      throw badRequest(
        data.ticketTypeId ? 'INVALID_TICKET_TYPE' : 'TICKET_TYPE_REQUIRED',
        data.ticketTypeId
          ? 'Choose an active ticket type of this breakfast'
          : 'This breakfast has several ticket types: choose one',
      );
    type = type!;

    const member = await db.member.findUnique({ where: { id: data.memberId } });
    if (!member || member.deletedAt) throw notFound('Member');

    const existing = await db.breakfastTicket.findUnique({
      where: { breakfastEventId_memberId: { breakfastEventId: eventId, memberId: member.id } },
    });
    if (existing && existing.status !== 'cancelled')
      throw conflict('ALREADY_REGISTERED', 'This member already has a ticket for this breakfast', {
        id: existing.id,
      });

    const requireVerification = await this.requireVerification(actor);
    const status = deriveTicketStatus({
      current: 'unpaid',
      amountDueMinor: type.priceMinor,
      paidMinor: existing?.amountPaidMinor ?? 0,
      verifiedMinor: existing?.amountVerifiedMinor ?? 0,
      requireVerification,
    });

    try {
      const ticket = await db.$transaction(async (tx) => {
        if (existing) {
          // Reinstate: the cancelled row takes the type and price chosen now.
          const res = await tx.breakfastTicket.updateMany({
            where: { id: existing.id, status: 'cancelled' },
            data: {
              ticketTypeId: type.id,
              amountDueMinor: type.priceMinor,
              status,
              cancelReason: null,
            },
          });
          if (res.count !== 1)
            throw conflict('TICKET_CHANGED_CONCURRENTLY', 'The ticket was changed meanwhile');
          const t = await tx.breakfastTicket.findUniqueOrThrow({
            where: { id: existing.id },
            include: ticketInclude,
          });
          await this.audit.record(tx, actor, {
            action: 'ticket.reinstate',
            entityType: 'breakfast_ticket',
            entityId: t.id,
            before: { status: existing.status, cancelReason: existing.cancelReason },
            after: { status: t.status, ticketTypeId: type.id, amountDueMinor: t.amountDueMinor },
          });
          return t;
        }
        const t = await tx.breakfastTicket.create({
          data: {
            tenantId: actor.tenantId!,
            breakfastEventId: eventId,
            ticketTypeId: type.id,
            memberId: member.id,
            amountDueMinor: type.priceMinor,
            status,
            createdBy: actor.userId,
          },
          include: ticketInclude,
        });
        await this.audit.record(tx, actor, {
          action: 'ticket.create',
          entityType: 'breakfast_ticket',
          entityId: t.id,
          after: {
            breakfastEventId: eventId,
            memberId: member.id,
            ticketTypeId: type.id,
            amountDueMinor: t.amountDueMinor,
            status: t.status,
          },
        });
        return t;
      });
      return {
        status: existing ? ('reinstated' as const) : ('created' as const),
        ticket: this.toTicket(ticket, requireVerification),
      };
    } catch (e) {
      // Two concurrent registrations: the unique (event, member) index decides.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw conflict('ALREADY_REGISTERED', 'This member already has a ticket for this breakfast');
      throw e;
    }
  }

  /**
   * Cancel a ticket. Only a ticket with no live payments can be cancelled: to refund, void the
   * payments first (with the refund as the reason), then cancel.
   */
  async cancel(actor: Actor, id: string, reason: string) {
    const db = this.db(actor);
    const t = await db.breakfastTicket.findUnique({ where: { id } });
    if (!t) throw notFound('Ticket');
    if (t.status === 'cancelled')
      throw conflict('ALREADY_CANCELLED', 'This ticket is already cancelled');
    if (t.amountPaidMinor > 0)
      throw conflict(
        'TICKET_HAS_PAYMENTS',
        'Void this ticket’s payments (for example as a refund) before cancelling it',
      );
    const requireVerification = await this.requireVerification(actor);
    return db.$transaction(async (tx) => {
      const res = await tx.breakfastTicket.updateMany({
        where: { id, status: { not: 'cancelled' }, amountPaidMinor: 0 },
        data: { status: 'cancelled', cancelReason: reason },
      });
      if (res.count !== 1)
        throw conflict('TICKET_CHANGED_CONCURRENTLY', 'The ticket was changed meanwhile');
      const updated = await tx.breakfastTicket.findUniqueOrThrow({
        where: { id },
        include: ticketInclude,
      });
      await this.audit.record(tx, actor, {
        action: 'ticket.cancel',
        entityType: 'breakfast_ticket',
        entityId: id,
        before: { status: t.status },
        after: { status: 'cancelled', reason },
      });
      return this.toTicket(updated, requireVerification);
    });
  }

  // ---------- payments ----------
  /**
   * Lock the ticket row so concurrent payments on it serialise their totals. Call it before
   * inserting a payment: the insert shares a lock on this row, and upgrading later deadlocks.
   */
  private async lock(tx: Tx, ticketId: string) {
    await tx.$queryRaw`SELECT id FROM breakfast_tickets WHERE id = ${ticketId}::uuid FOR UPDATE`;
  }

  private async recompute(tx: Tx, ticketId: string) {
    const t = await tx.breakfastTicket.findUniqueOrThrow({ where: { id: ticketId } });
    const [all, verified] = await Promise.all([
      tx.ticketPayment.aggregate({
        where: { breakfastTicketId: ticketId, voidedAt: null },
        _sum: { amountMinor: true },
      }),
      tx.ticketPayment.aggregate({
        where: { breakfastTicketId: ticketId, voidedAt: null, verifiedAt: { not: null } },
        _sum: { amountMinor: true },
      }),
    ]);
    const paidMinor = all._sum.amountMinor ?? 0;
    const verifiedMinor = verified._sum.amountMinor ?? 0;
    const requireVerification = await this.settings.get(
      t.tenantId,
      'payments.require_verification',
      tx,
    );
    const updated = await tx.breakfastTicket.update({
      where: { id: ticketId },
      data: {
        amountPaidMinor: paidMinor,
        amountVerifiedMinor: verifiedMinor,
        status: deriveTicketStatus({
          current: t.status,
          amountDueMinor: t.amountDueMinor,
          paidMinor,
          verifiedMinor,
          requireVerification,
        }),
      },
      include: ticketInclude,
    });
    return this.toTicket(updated, requireVerification);
  }

  /** Record a manual ticket payment (Brief-2 scenario 6). Idempotent on `idempotencyKey`. */
  async recordPayment(actor: Actor, ticketId: string, input: PaymentCreateInput) {
    const data = paymentCreateSchema.parse(input);
    const db = this.db(actor);
    const findExisting = () =>
      db.ticketPayment.findFirst({ where: { idempotencyKey: data.idempotencyKey } });
    if (data.idempotencyKey) {
      const existing = await findExisting();
      if (existing) return { status: 'existing' as const, payment: toPayment(existing) };
    }
    const t = await db.breakfastTicket.findUnique({ where: { id: ticketId } });
    if (!t) throw notFound('Ticket');
    if (t.status === 'cancelled') throw conflict('TICKET_CANCELLED', 'This ticket was cancelled');

    const run = () =>
      db.$transaction(async (tx) => {
        await this.lock(tx, ticketId);
        const payment = await tx.ticketPayment.create({
          data: {
            tenantId: actor.tenantId!,
            breakfastTicketId: ticketId,
            amountMinor: data.amountMinor,
            method: data.method,
            reference: data.reference ?? null,
            paidAt: data.paidAt ? new Date(data.paidAt) : new Date(),
            recordedBy: actor.userId,
            idempotencyKey: data.idempotencyKey ?? null,
          },
        });
        const ticket = await this.recompute(tx, ticketId);
        if (ticket.status === 'cancelled')
          throw conflict('TICKET_CANCELLED', 'This ticket was cancelled');
        await this.audit.record(tx, actor, {
          action: 'ticket_payment.record',
          entityType: 'ticket_payment',
          entityId: payment.id,
          after: payment,
        });
        return { payment, ticket };
      });
    let created: Awaited<ReturnType<typeof run>>;
    try {
      created = await run();
    } catch (e) {
      if (
        data.idempotencyKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const existing = await findExisting();
        if (existing) return { status: 'existing' as const, payment: toPayment(existing) };
      }
      throw e;
    }
    this.events.emit(EVENTS.paymentRecorded, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: created.payment.id,
      kind: 'ticket',
      amountMinor: created.payment.amountMinor,
    });
    return {
      status: 'created' as const,
      payment: toPayment(created.payment),
      ticket: created.ticket,
    };
  }

  async voidPayment(actor: Actor, paymentId: string, reason: string) {
    const db = this.db(actor);
    const payment = await db.ticketPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw notFound('Payment');
    if (payment.voidedAt) throw conflict('ALREADY_VOIDED', 'This payment is already voided');
    const result = await db.$transaction(async (tx) => {
      await this.lock(tx, payment.breakfastTicketId);
      const res = await tx.ticketPayment.updateMany({
        where: { id: paymentId, voidedAt: null },
        data: { voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason },
      });
      if (res.count !== 1)
        throw conflict('PAYMENT_CHANGED_CONCURRENTLY', 'The payment was changed meanwhile');
      const voided = await tx.ticketPayment.findUniqueOrThrow({ where: { id: paymentId } });
      const ticket = await this.recompute(tx, payment.breakfastTicketId);
      await this.audit.record(tx, actor, {
        action: 'ticket_payment.void',
        entityType: 'ticket_payment',
        entityId: paymentId,
        after: { voidReason: reason },
      });
      return { payment: toPayment(voided), ticket };
    });
    this.events.emit(EVENTS.paymentVoided, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: paymentId,
      kind: 'ticket',
    });
    return result;
  }

  /** Verify a ticket payment: same rules as dues (DL-040, someone other than the recorder). */
  async verifyPayment(actor: Actor, paymentId: string) {
    const db = this.db(actor);
    const payment = await db.ticketPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw notFound('Payment');
    if (payment.voidedAt) throw conflict('ALREADY_VOIDED', 'A voided payment cannot be verified');
    if (payment.verifiedAt) throw conflict('ALREADY_VERIFIED', 'This payment is already verified');
    if (payment.recordedBy === actor.userId)
      throw new AppError(
        403,
        'SELF_VERIFICATION',
        'Someone other than the person who recorded a payment must verify it',
      );
    const result = await db.$transaction(async (tx) => {
      await this.lock(tx, payment.breakfastTicketId);
      const res = await tx.ticketPayment.updateMany({
        where: { id: paymentId, verifiedAt: null, voidedAt: null },
        data: { verifiedAt: new Date(), verifiedBy: actor.userId },
      });
      if (res.count !== 1)
        throw conflict('PAYMENT_CHANGED_CONCURRENTLY', 'The payment was changed meanwhile');
      const verified = await tx.ticketPayment.findUniqueOrThrow({ where: { id: paymentId } });
      const ticket = await this.recompute(tx, payment.breakfastTicketId);
      await this.audit.record(tx, actor, {
        action: 'ticket_payment.verify',
        entityType: 'ticket_payment',
        entityId: paymentId,
        after: { verifiedAt: verified.verifiedAt },
      });
      return { payment: toPayment(verified), ticket };
    });
    this.events.emit(EVENTS.paymentVerified, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: paymentId,
      kind: 'ticket',
    });
    return result;
  }
}
