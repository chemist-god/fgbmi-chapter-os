import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, SubscriptionPayment } from '@prisma/client';
import {
  deriveSubscriptionStatus,
  GenerateDuesInput,
  Paginated,
  paymentCreateSchema,
  PaymentCreateInput,
  PaymentRow,
  periodEnd,
  PlanCreateInput,
  planCreateSchema,
  PlanRow,
  PlanUpdateInput,
  SubscriptionListQuery,
  SubscriptionRow,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { AuditService } from '../audit/audit.service';
import { AppError, conflict, notFound } from '../common/errors';
import { SettingsService } from '../settings/settings.service';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, diff, paginate } from '../common/util';
import type { Actor } from '../policy/policy';
import { memberSearchWhere } from '../members/members.service';

const toPlan = (p: {
  id: string;
  name: string;
  amountMinor: number;
  currency: string;
  period: PlanRow['period'];
  active: boolean;
}): PlanRow => ({
  id: p.id,
  name: p.name,
  amountMinor: p.amountMinor,
  currency: p.currency,
  period: p.period,
  active: p.active,
});

const toPayment = (p: SubscriptionPayment): PaymentRow => ({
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

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly settings: SettingsService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  // ---------- plans ----------
  async plans(actor: Actor) {
    const plans = await this.db(actor).subscriptionPlan.findMany({
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    return plans.map(toPlan);
  }

  async createPlan(actor: Actor, input: PlanCreateInput) {
    const data = planCreateSchema.parse(input);
    return this.db(actor).$transaction(async (tx) => {
      const plan = await tx.subscriptionPlan.create({
        data: { ...data, tenantId: actor.tenantId! },
      });
      await this.audit.record(tx, actor, {
        action: 'plan.create',
        entityType: 'subscription_plan',
        entityId: plan.id,
        after: plan,
      });
      return toPlan(plan);
    });
  }

  async updatePlan(actor: Actor, id: string, input: PlanUpdateInput) {
    const plan = await this.db(actor).subscriptionPlan.findUnique({ where: { id } });
    if (!plan) throw notFound('Plan');
    const data = planCreateSchema.partial().parse(input);
    return this.db(actor).$transaction(async (tx) => {
      const updated = await tx.subscriptionPlan.update({ where: { id }, data });
      const d = diff(plan, data);
      if (d.changed)
        await this.audit.record(tx, actor, {
          action: 'plan.update',
          entityType: 'subscription_plan',
          entityId: id,
          ...d,
        });
      return toPlan(updated);
    });
  }

  /** Create one subscription per active member for the period. Idempotent per member/plan/period. */
  async generate(actor: Actor, planId: string, input: GenerateDuesInput) {
    const db = this.db(actor);
    const plan = await db.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!plan) throw notFound('Plan');
    if (!plan.active) throw conflict('PLAN_INACTIVE', 'This plan is not active');
    const members = await db.member.findMany({
      where: { status: 'active', deletedAt: null },
      select: { id: true },
    });
    const start = dateIn(input.periodStart)!;
    const end = dateIn(periodEnd(input.periodStart, plan.period))!;
    const result = await db.$transaction(async (tx) => {
      const r = await tx.memberSubscription.createMany({
        data: members.map((m) => ({
          tenantId: actor.tenantId!,
          memberId: m.id,
          planId,
          periodStart: start,
          periodEnd: end,
          amountDueMinor: plan.amountMinor,
          status: plan.amountMinor === 0 ? 'paid' : 'unpaid',
        })),
        skipDuplicates: true,
      });
      await this.audit.record(tx, actor, {
        action: 'dues.generate',
        entityType: 'subscription_plan',
        entityId: planId,
        after: { periodStart: input.periodStart, created: r.count },
      });
      return r;
    });
    return {
      created: result.count,
      alreadyExisted: members.length - result.count,
      periodEnd: dateOut(end),
    };
  }

  // ---------- subscriptions ----------
  private toRow(
    s: Prisma.MemberSubscriptionGetPayload<{ include: { member: true; plan: true } }>,
  ): SubscriptionRow {
    return {
      id: s.id,
      member: {
        id: s.member.id,
        memberNumber: s.member.memberNumber,
        firstName: s.member.firstName,
        lastName: s.member.lastName,
        phone: s.member.phone,
      },
      plan: { id: s.plan.id, name: s.plan.name, period: s.plan.period },
      periodStart: dateOut(s.periodStart)!,
      periodEnd: dateOut(s.periodEnd)!,
      amountDueMinor: s.amountDueMinor,
      amountPaidMinor: s.amountPaidMinor,
      amountVerifiedMinor: s.amountVerifiedMinor,
      status: s.status,
      waiveReason: s.waiveReason,
    };
  }

  async list(
    actor: Actor,
    q: SubscriptionListQuery,
  ): Promise<Paginated<SubscriptionRow> & { totals: Record<string, number> }> {
    const where: Prisma.MemberSubscriptionWhereInput = {
      planId: q.planId,
      periodStart: q.periodStart ? dateIn(q.periodStart)! : undefined,
      status: q.status,
      member: { deletedAt: null, ...memberSearchWhere(q.search) },
    };
    const db = this.db(actor);
    const [rows, total, groups] = await Promise.all([
      db.memberSubscription.findMany({
        where,
        include: { member: true, plan: true },
        orderBy: [{ periodStart: 'desc' }, { member: { lastName: 'asc' } }],
        ...paginate(q.page, q.pageSize),
      }),
      db.memberSubscription.count({ where }),
      db.memberSubscription.groupBy({
        by: ['status'],
        where: { ...where, status: undefined },
        _count: { _all: true },
        _sum: { amountDueMinor: true, amountPaidMinor: true, amountVerifiedMinor: true },
      }),
    ]);
    const totals: Record<string, number> = { dueMinor: 0, paidMinor: 0, verifiedMinor: 0 };
    for (const g of groups) {
      totals[g.status] = g._count._all;
      totals.dueMinor += g._sum.amountDueMinor ?? 0;
      totals.paidMinor += g._sum.amountPaidMinor ?? 0;
      totals.verifiedMinor += g._sum.amountVerifiedMinor ?? 0;
    }
    return {
      data: rows.map((r) => this.toRow(r)),
      meta: { page: q.page, pageSize: q.pageSize, total },
      totals,
    };
  }

  async forMember(actor: Actor, memberId: string) {
    const subs = await this.db(actor).memberSubscription.findMany({
      where: { memberId },
      include: { member: true, plan: true, payments: { orderBy: { paidAt: 'desc' } } },
      orderBy: { periodStart: 'desc' },
    });
    return subs.map((s) => ({ ...this.toRow(s), payments: s.payments.map(toPayment) }));
  }

  /**
   * Lock the dues row at the start of any transaction that changes what was paid, so payments
   * recorded at the same moment add up one after another. It must come before the payment insert:
   * the insert takes a shared lock on this row, and upgrading that later deadlocks.
   */
  private async lock(tx: Tx, subscriptionId: string) {
    await tx.$queryRaw`SELECT id FROM member_subscriptions WHERE id = ${subscriptionId}::uuid FOR UPDATE`;
    return tx.memberSubscription.findUniqueOrThrow({ where: { id: subscriptionId } });
  }

  private async recompute(tx: Tx, subscriptionId: string) {
    const sub = await tx.memberSubscription.findUniqueOrThrow({ where: { id: subscriptionId } });
    const [all, verified] = await Promise.all([
      tx.subscriptionPayment.aggregate({
        where: { memberSubscriptionId: subscriptionId, voidedAt: null },
        _sum: { amountMinor: true },
      }),
      tx.subscriptionPayment.aggregate({
        where: { memberSubscriptionId: subscriptionId, voidedAt: null, verifiedAt: { not: null } },
        _sum: { amountMinor: true },
      }),
    ]);
    const paidMinor = all._sum.amountMinor ?? 0;
    const verifiedMinor = verified._sum.amountMinor ?? 0;
    const requireVerification = await this.settings.get(
      sub.tenantId,
      'payments.require_verification',
      tx,
    );
    return tx.memberSubscription.update({
      where: { id: subscriptionId },
      data: {
        amountPaidMinor: paidMinor,
        amountVerifiedMinor: verifiedMinor,
        status: deriveSubscriptionStatus({
          current: sub.status,
          amountDueMinor: sub.amountDueMinor,
          paidMinor,
          verifiedMinor,
          requireVerification,
        }),
      },
      include: { member: true, plan: true },
    });
  }

  /**
   * Verify a payment (DL-040). Someone other than the recorder must do it (assumption under
   * Q16). Verification is set once; the database trigger refuses any later change.
   */
  async verifyPayment(actor: Actor, paymentId: string) {
    const db = this.db(actor);
    const payment = await db.subscriptionPayment.findUnique({ where: { id: paymentId } });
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
      await this.lock(tx, payment.memberSubscriptionId);
      const res = await tx.subscriptionPayment.updateMany({
        where: { id: paymentId, verifiedAt: null, voidedAt: null },
        data: { verifiedAt: new Date(), verifiedBy: actor.userId },
      });
      if (res.count !== 1)
        throw conflict('PAYMENT_CHANGED_CONCURRENTLY', 'The payment was changed meanwhile');
      const verified = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
      const subscription = await this.recompute(tx, payment.memberSubscriptionId);
      await this.audit.record(tx, actor, {
        action: 'payment.verify',
        entityType: 'subscription_payment',
        entityId: paymentId,
        after: { verifiedAt: verified.verifiedAt },
      });
      return { payment: toPayment(verified), subscription: this.toRow(subscription) };
    });
    this.events.emit(EVENTS.paymentVerified, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: paymentId,
    });
    return result;
  }

  /** Record a manual payment. Idempotent on `idempotencyKey` (retries and double taps). */
  async recordPayment(actor: Actor, subscriptionId: string, input: PaymentCreateInput) {
    const data = paymentCreateSchema.parse(input);
    const db = this.db(actor);
    if (data.idempotencyKey) {
      const existing = await db.subscriptionPayment.findFirst({
        where: { idempotencyKey: data.idempotencyKey },
      });
      if (existing) return { status: 'existing' as const, payment: toPayment(existing) };
    }
    const sub = await db.memberSubscription.findUnique({ where: { id: subscriptionId } });
    if (!sub) throw notFound('Subscription');
    if (sub.status === 'waived')
      throw conflict('SUBSCRIPTION_WAIVED', 'This subscription was waived');

    const run = () =>
      db.$transaction(async (tx) => {
        if ((await this.lock(tx, subscriptionId)).status === 'waived')
          throw conflict('SUBSCRIPTION_WAIVED', 'This subscription was waived');
        const payment = await tx.subscriptionPayment.create({
          data: {
            tenantId: actor.tenantId!,
            memberSubscriptionId: subscriptionId,
            amountMinor: data.amountMinor,
            method: data.method,
            reference: data.reference ?? null,
            paidAt: data.paidAt ? new Date(data.paidAt) : new Date(),
            recordedBy: actor.userId,
            idempotencyKey: data.idempotencyKey ?? null,
          },
        });
        const subscription = await this.recompute(tx, subscriptionId);
        await this.audit.record(tx, actor, {
          action: 'payment.record',
          entityType: 'subscription_payment',
          entityId: payment.id,
          after: payment,
        });
        return { payment, subscription };
      });
    let created: Awaited<ReturnType<typeof run>>;
    try {
      created = await run();
    } catch (e) {
      // Two concurrent retries with the same key: the loser returns the winner's payment.
      if (
        data.idempotencyKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const existing = await db.subscriptionPayment.findFirst({
          where: { idempotencyKey: data.idempotencyKey },
        });
        if (existing) return { status: 'existing' as const, payment: toPayment(existing) };
      }
      throw e;
    }
    const { payment, subscription } = created;
    this.events.emit(EVENTS.paymentRecorded, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: payment.id,
      kind: 'subscription',
      amountMinor: payment.amountMinor,
    });
    return {
      status: 'created' as const,
      payment: toPayment(payment),
      subscription: this.toRow(subscription),
    };
  }

  async voidPayment(actor: Actor, paymentId: string, reason: string) {
    const db = this.db(actor);
    const payment = await db.subscriptionPayment.findUnique({ where: { id: paymentId } });
    if (!payment) throw notFound('Payment');
    if (payment.voidedAt) throw conflict('ALREADY_VOIDED', 'This payment is already voided');
    const result = await db.$transaction(async (tx) => {
      await this.lock(tx, payment.memberSubscriptionId);
      const res = await tx.subscriptionPayment.updateMany({
        where: { id: paymentId, voidedAt: null },
        data: { voidedAt: new Date(), voidedBy: actor.userId, voidReason: reason },
      });
      if (res.count !== 1)
        throw conflict('PAYMENT_CHANGED_CONCURRENTLY', 'The payment was changed meanwhile');
      const voided = await tx.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
      const subscription = await this.recompute(tx, payment.memberSubscriptionId);
      await this.audit.record(tx, actor, {
        action: 'payment.void',
        entityType: 'subscription_payment',
        entityId: paymentId,
        after: { voidReason: reason },
      });
      return { payment: toPayment(voided), subscription: this.toRow(subscription) };
    });
    this.events.emit(EVENTS.paymentVoided, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: paymentId,
    });
    return result;
  }

  async waive(actor: Actor, subscriptionId: string, reason: string) {
    const db = this.db(actor);
    const sub = await db.memberSubscription.findUnique({ where: { id: subscriptionId } });
    if (!sub) throw notFound('Subscription');
    return db.$transaction(async (tx) => {
      await this.lock(tx, subscriptionId);
      const updated = await tx.memberSubscription.update({
        where: { id: subscriptionId },
        data: { status: 'waived', waiveReason: reason },
        include: { member: true, plan: true },
      });
      await this.audit.record(tx, actor, {
        action: 'subscription.waive',
        entityType: 'member_subscription',
        entityId: subscriptionId,
        before: { status: sub.status },
        after: { status: 'waived', reason },
      });
      return this.toRow(updated);
    });
  }
}
