import { deriveSubscriptionStatus } from '@chapter-os/shared';
import { makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

describe('Payment verification (DL-040) and payment integrity', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let planId: string;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    // Three extra members so each test has its own obligation.
    for (let i = 0; i < 6; i++) await makeMember(ctx.prisma, c.tenant.id);
    planId = (
      await c.financeLead.agent
        .post('/api/v1/subscription-plans')
        .send({ name: 'Annual dues', amountMinor: 24000, period: 'annual' })
        .expect(201)
    ).body.id;
    await c.financeLead.agent
      .post(`/api/v1/subscription-plans/${planId}/generate`)
      .send({ periodStart: '2026-01-01' })
      .expect(200);
  });
  afterAll(() => teardown(ctx));

  let used = 0;
  const nextSub = async () => {
    const subs = await ctx.prisma.memberSubscription.findMany({
      where: { tenantId: c.tenant.id, planId },
      orderBy: { id: 'asc' },
    });
    return subs[used++].id;
  };
  const pay = (subId: string, amountMinor: number, agent = c.financeOfficer.agent) =>
    agent
      .post(`/api/v1/subscriptions/${subId}/payments`)
      .send({ amountMinor, method: 'cash' })
      .expect(201);
  const verify = (paymentId: string, agent = c.financeLead.agent) =>
    agent.post(`/api/v1/subscription-payments/${paymentId}/verify`);
  const setRequire = (on: boolean) =>
    c.president.agent
      .patch('/api/v1/settings')
      .send({ 'payments.require_verification': on })
      .expect(200);

  it('with verification off, a payment counts at once and can still be verified', async () => {
    const sub = await nextSub();
    const p = await pay(sub, 24000);
    expect(p.body.subscription).toMatchObject({
      status: 'paid',
      amountPaidMinor: 24000,
      amountVerifiedMinor: 0,
    });
    const v = await verify(p.body.payment.id).expect(200);
    expect(v.body.payment.verifiedBy).toBe(c.financeLead.member.userId);
    expect(v.body.subscription).toMatchObject({ status: 'paid', amountVerifiedMinor: 24000 });
    const audit = await ctx.prisma.auditLog.count({
      where: { entityId: p.body.payment.id, action: 'payment.verify' },
    });
    expect(audit).toBe(1);
  });

  it('refuses self-verification, double verification, voided payments and non-finance staff', async () => {
    const sub = await nextSub();
    const own = await pay(sub, 5000, c.financeLead.agent);
    const self = await verify(own.body.payment.id).expect(403);
    expect(self.body.error.code).toBe('SELF_VERIFICATION');

    const p = await pay(sub, 5000);
    await verify(p.body.payment.id, c.financeOfficer.agent).expect(403);
    await verify(p.body.payment.id, c.membershipLead.agent).expect(403);
    await verify(p.body.payment.id).expect(200);
    expect((await verify(p.body.payment.id).expect(409)).body.error.code).toBe('ALREADY_VERIFIED');

    const q = await pay(sub, 1000);
    await c.financeLead.agent
      .post(`/api/v1/subscription-payments/${q.body.payment.id}/void`)
      .send({ reason: 'Typed twice' })
      .expect(200);
    expect((await verify(q.body.payment.id).expect(409)).body.error.code).toBe('ALREADY_VOIDED');
  });

  it('with verification on, unverified money shows Pending verification until verified', async () => {
    await setRequire(true);
    try {
      const sub = await nextSub();
      const p1 = await pay(sub, 10000);
      expect(p1.body.subscription.status).toBe('pending_verification');
      await verify(p1.body.payment.id).expect(200);
      const p2 = await pay(sub, 14000);
      expect(p2.body.subscription).toMatchObject({ status: 'partial', amountPaidMinor: 24000 });
      const v = await verify(p2.body.payment.id).expect(200);
      expect(v.body.subscription.status).toBe('paid');
      const filtered = await c.financeLead.agent
        .get(`/api/v1/subscriptions?status=pending_verification&planId=${planId}`)
        .expect(200);
      expect(
        filtered.body.data.every((r: { status: string }) => r.status === 'pending_verification'),
      ).toBe(true);
    } finally {
      await setRequire(false);
    }
  });

  it('recomputes every cached status when the setting changes, matching the shared rule', async () => {
    const paidUnverified = await nextSub();
    await pay(paidUnverified, 24000);
    const check = async (requireVerification: boolean) => {
      const subs = await ctx.prisma.memberSubscription.findMany({
        where: { tenantId: c.tenant.id },
      });
      for (const s of subs)
        expect(s.status).toBe(
          deriveSubscriptionStatus({
            current: s.status === 'waived' ? 'waived' : 'unpaid',
            amountDueMinor: s.amountDueMinor,
            paidMinor: s.amountPaidMinor,
            verifiedMinor: s.amountVerifiedMinor,
            requireVerification,
          }),
        );
      return subs;
    };
    await setRequire(true);
    const on = await check(true);
    expect(on.find((s) => s.id === paidUnverified)!.status).toBe('pending_verification');
    await setRequire(false);
    const off = await check(false);
    expect(off.find((s) => s.id === paidUnverified)!.status).toBe('paid');
  });

  it('lets the database refuse moving, re-verifying or negative payments', async () => {
    const sub = await nextSub();
    const other = await nextSub();
    const p = await pay(sub, 2000);
    await expect(
      ctx.prisma.subscriptionPayment.update({
        where: { id: p.body.payment.id },
        data: { memberSubscriptionId: other },
      }),
    ).rejects.toThrow(/append-only/);
    await verify(p.body.payment.id).expect(200);
    await expect(
      ctx.prisma.subscriptionPayment.update({
        where: { id: p.body.payment.id },
        data: { verifiedBy: c.president.member.userId },
      }),
    ).rejects.toThrow(/already verified/);
    await expect(
      ctx.prisma.subscriptionPayment.create({
        data: {
          tenantId: c.tenant.id,
          memberSubscriptionId: sub,
          amountMinor: -500,
          method: 'cash',
          paidAt: new Date(),
          recordedBy: c.financeLead.member.userId!,
        },
      }),
    ).rejects.toThrow(/amount_positive/);
    await expect(
      ctx.prisma.subscriptionPlan.update({ where: { id: planId }, data: { amountMinor: -1 } }),
    ).rejects.toThrow(/nonnegative/);
  });
});
