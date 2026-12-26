import { randomUUID } from 'crypto';
import { makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

const PRICE = 15000;

describe('Breakfast tickets (M3: DL-042, DL-043; Brief-2 scenarios 5 and 6)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let eventId: string;
  let standardTypeId: string;
  const members: string[] = [];

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
    for (let i = 0; i < 10; i++)
      members.push((await makeMember(ctx.prisma, c.tenant.id)).member.id);
  });
  afterAll(() => teardown(ctx));

  let next = 0;
  const nextMember = () => members[next++];
  const register = (memberId: string, extra: Record<string, unknown> = {}) =>
    c.financeLead.agent
      .post(`/api/v1/breakfast-meetings/${eventId}/registrations`)
      .send({ memberId, ...extra });
  const pay = (ticketId: string, amountMinor: number, agent = c.financeOfficer.agent) =>
    agent
      .post(`/api/v1/breakfast-registrations/${ticketId}/payments`)
      .send({ amountMinor, method: 'mobile_money' });

  it('opens ticket sales only for a breakfast meeting, once, with a Standard type', async () => {
    const monday = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'monday', meetingDate: '2027-01-04' })
      .expect(201);
    const wrong = await c.financeLead.agent
      .post('/api/v1/breakfast-meetings')
      .send({ meetingId: monday.body.id, standardPriceMinor: PRICE })
      .expect(400);
    expect(wrong.body.error.code).toBe('NOT_A_BREAKFAST_MEETING');

    const meeting = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'breakfast', meetingDate: '2027-01-09', theme: 'Kingdom business' })
      .expect(201);
    const res = await c.financeLead.agent
      .post('/api/v1/breakfast-meetings')
      .send({ meetingId: meeting.body.id, standardPriceMinor: PRICE })
      .expect(201);
    eventId = res.body.id;
    expect(res.body.meeting).toMatchObject({
      meetingDate: '2027-01-09',
      theme: 'Kingdom business',
    });
    expect(res.body.ticketTypes).toEqual([
      expect.objectContaining({ name: 'Standard', priceMinor: PRICE, active: true }),
    ]);
    standardTypeId = res.body.ticketTypes[0].id;

    const again = await c.financeLead.agent
      .post('/api/v1/breakfast-meetings')
      .send({ meetingId: meeting.body.id, standardPriceMinor: PRICE })
      .expect(409);
    expect(again.body.error.code).toBe('BREAKFAST_EXISTS');
  });

  it('scenario 5: registers a member at the type price; a second registration is 409', async () => {
    const memberId = nextMember();
    const res = await register(memberId).expect(201);
    expect(res.body.status).toBe('created');
    expect(res.body.ticket).toMatchObject({
      status: 'unpaid',
      amountDueMinor: PRICE,
      outstandingMinor: PRICE,
      ticketType: { id: standardTypeId, name: 'Standard' },
      member: { id: memberId },
    });
    const dup = await register(memberId).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_REGISTERED');
    expect(dup.body.error.details.id).toBe(res.body.ticket.id);
    expect(
      await ctx.prisma.breakfastTicket.count({ where: { breakfastEventId: eventId, memberId } }),
    ).toBe(1);
    expect(
      await ctx.prisma.auditLog.count({
        where: { entityId: res.body.ticket.id, action: 'ticket.create' },
      }),
    ).toBe(1);
  });

  it('concurrent registrations for one member create one ticket', async () => {
    const memberId = nextMember();
    const results = await Promise.all([register(memberId), register(memberId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('scenario 6: a partial payment leaves an outstanding balance on the not-yet-paid list', async () => {
    const memberId = nextMember();
    const t = (await register(memberId).expect(201)).body.ticket;
    const p = await pay(t.id, 5000).expect(201);
    expect(p.body.ticket).toMatchObject({
      status: 'partial',
      amountPaidMinor: 5000,
      outstandingMinor: PRICE - 5000,
    });
    const unpaid = await c.officer.agent
      .get(`/api/v1/breakfast-meetings/${eventId}/unpaid`)
      .expect(200);
    const row = unpaid.body.find((r: { id: string }) => r.id === t.id);
    expect(row).toMatchObject({ outstandingMinor: PRICE - 5000 });
    expect(row.member.phone).toMatch(/^\+233/); // for tap-to-call

    await pay(t.id, PRICE - 5000).expect(201);
    const after = await c.officer.agent
      .get(`/api/v1/breakfast-meetings/${eventId}/unpaid`)
      .expect(200);
    expect(after.body.some((r: { id: string }) => r.id === t.id)).toBe(false);

    const event = await c.president.agent.get(`/api/v1/breakfast-meetings/${eventId}`).expect(200);
    expect(event.body.counts.paid).toBeGreaterThanOrEqual(1);
    expect(event.body.totals.paidMinor).toBeGreaterThanOrEqual(PRICE);
  });

  it('a double-tapped payment (same idempotency key) creates one row', async () => {
    const t = (await register(nextMember()).expect(201)).body.ticket;
    const key = randomUUID();
    const send = () =>
      c.financeOfficer.agent
        .post(`/api/v1/breakfast-registrations/${t.id}/payments`)
        .send({ amountMinor: 2000, method: 'cash', idempotencyKey: key });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.body.status, b.body.status].sort()).toEqual(['created', 'existing']);
    expect(a.body.payment.id).toBe(b.body.payment.id);
    const third = await send().expect(201);
    expect(third.body.status).toBe('existing');
    expect(await ctx.prisma.ticketPayment.count({ where: { breakfastTicketId: t.id } })).toBe(1);
    const ticket = await c.financeLead.agent
      .get(`/api/v1/breakfast-registrations/${t.id}`)
      .expect(200);
    expect(ticket.body).toMatchObject({ amountPaidMinor: 2000, status: 'partial' });
    expect(ticket.body.payments).toHaveLength(1);
  });

  it('ticket and subscription statuses are independent', async () => {
    const memberId = nextMember();
    const plan = await c.financeLead.agent
      .post('/api/v1/subscription-plans')
      .send({ name: 'Monthly dues', amountMinor: 5000, period: 'monthly' })
      .expect(201);
    await c.financeLead.agent
      .post(`/api/v1/subscription-plans/${plan.body.id}/generate`)
      .send({ periodStart: '2027-01-01' })
      .expect(200);
    const sub = await ctx.prisma.memberSubscription.findFirstOrThrow({
      where: { memberId, planId: plan.body.id },
    });
    const t = (await register(memberId).expect(201)).body.ticket;

    await pay(t.id, PRICE).expect(201);
    expect(
      (await ctx.prisma.memberSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status,
    ).toBe('unpaid');

    await c.financeOfficer.agent
      .post(`/api/v1/subscriptions/${sub.id}/payments`)
      .send({ amountMinor: 1000, method: 'cash' })
      .expect(201);
    const ticket = await ctx.prisma.breakfastTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(ticket).toMatchObject({ status: 'paid', amountPaidMinor: PRICE });
    expect(
      (await ctx.prisma.memberSubscription.findUniqueOrThrow({ where: { id: sub.id } })).status,
    ).toBe('partial');
  });

  it('refund: void the payment with a reason, then cancel; cancelled tickets take no payments', async () => {
    const memberId = nextMember();
    const t = (await register(memberId).expect(201)).body.ticket;
    const p = await pay(t.id, PRICE).expect(201);

    const blocked = await c.financeLead.agent
      .post(`/api/v1/breakfast-registrations/${t.id}/cancel`)
      .send({ reason: 'Travelling' })
      .expect(409);
    expect(blocked.body.error.code).toBe('TICKET_HAS_PAYMENTS');

    await c.financeOfficer.agent
      .post(`/api/v1/ticket-payments/${p.body.payment.id}/void`)
      .send({ reason: 'Refunded' })
      .expect(403);
    const v = await c.financeLead.agent
      .post(`/api/v1/ticket-payments/${p.body.payment.id}/void`)
      .send({ reason: 'Refunded in cash, travelling' })
      .expect(200);
    expect(v.body.ticket).toMatchObject({ status: 'unpaid', amountPaidMinor: 0 });

    const cancelled = await c.financeLead.agent
      .post(`/api/v1/breakfast-registrations/${t.id}/cancel`)
      .send({ reason: 'Travelling' })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Travelling',
      outstandingMinor: 0,
    });
    const late = await pay(t.id, 1000).expect(409);
    expect(late.body.error.code).toBe('TICKET_CANCELLED');

    // Registering again reinstates the same row.
    const back = await register(memberId).expect(201);
    expect(back.body).toMatchObject({
      status: 'reinstated',
      ticket: { id: t.id, status: 'unpaid', cancelReason: null },
    });
  });

  it('ticket types: several types need a choice; a price edit does not rewrite tickets', async () => {
    const vip = await c.financeLead.agent
      .post(`/api/v1/breakfast-meetings/${eventId}/ticket-types`)
      .send({ name: 'Couple', priceMinor: 25000 })
      .expect(201);
    await c.financeLead.agent
      .post(`/api/v1/breakfast-meetings/${eventId}/ticket-types`)
      .send({ name: 'Couple', priceMinor: 1 })
      .expect(409);

    const m = nextMember();
    const none = await register(m).expect(400);
    expect(none.body.error.code).toBe('TICKET_TYPE_REQUIRED');
    const t = (await register(m, { ticketTypeId: vip.body.id }).expect(201)).body.ticket;
    expect(t.amountDueMinor).toBe(25000);

    await c.financeLead.agent
      .patch(`/api/v1/ticket-types/${vip.body.id}`)
      .send({ priceMinor: 30000 })
      .expect(200);
    const after = await ctx.prisma.breakfastTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.amountDueMinor).toBe(25000);

    await c.financeLead.agent
      .patch(`/api/v1/ticket-types/${vip.body.id}`)
      .send({ active: false })
      .expect(200);
    const inactive = await register(nextMember(), { ticketTypeId: vip.body.id }).expect(400);
    expect(inactive.body.error.code).toBe('INVALID_TICKET_TYPE');
  });

  it('verification: someone else verifies; with the rule on, unverified money is pending', async () => {
    const t = (await register(nextMember()).expect(201)).body.ticket;
    const p = await pay(t.id, PRICE, c.financeLead.agent).expect(201);
    const self = await c.financeLead.agent
      .post(`/api/v1/ticket-payments/${p.body.payment.id}/verify`)
      .expect(403);
    expect(self.body.error.code).toBe('SELF_VERIFICATION');

    const t2 = await ctx.prisma.breakfastTicket.findFirstOrThrow({
      where: { breakfastEventId: eventId, status: 'partial' },
    });
    await c.president.agent
      .patch('/api/v1/settings')
      .send({ 'payments.require_verification': true })
      .expect(200);
    try {
      // Turning the rule on recomputes cached ticket statuses too.
      expect(
        (await ctx.prisma.breakfastTicket.findUniqueOrThrow({ where: { id: t.id } })).status,
      ).toBe('pending_verification');
      expect(
        (await ctx.prisma.breakfastTicket.findUniqueOrThrow({ where: { id: t2.id } })).status,
      ).toBe('pending_verification');
      const pending = await c.officer.agent
        .get(`/api/v1/breakfast-meetings/${eventId}/unpaid`)
        .expect(200);
      expect(pending.body.some((r: { id: string }) => r.id === t.id)).toBe(false);

      const v = await c.financeLead.agent
        .post(`/api/v1/ticket-payments/${p.body.payment.id}/verify`)
        .expect(403); // still self
      expect(v.body.error.code).toBe('SELF_VERIFICATION');
      const officerPaid = await pay(t2.id, 1000).expect(201);
      const ok = await c.financeLead.agent
        .post(`/api/v1/ticket-payments/${officerPaid.body.payment.id}/verify`)
        .expect(200);
      expect(ok.body.ticket).toMatchObject({ status: 'partial', amountVerifiedMinor: 1000 });
    } finally {
      await c.president.agent
        .patch('/api/v1/settings')
        .send({ 'payments.require_verification': false })
        .expect(200);
    }
    const back = await ctx.prisma.breakfastTicket.findUniqueOrThrow({ where: { id: t.id } });
    expect(back.status).toBe('paid');
  });

  it('ticket payments are append-only in the database', async () => {
    const payment = await ctx.prisma.ticketPayment.findFirstOrThrow({
      where: { tenantId: c.tenant.id, voidedAt: null },
    });
    await expect(
      ctx.prisma.ticketPayment.update({
        where: { id: payment.id },
        data: { amountMinor: payment.amountMinor + 1 },
      }),
    ).rejects.toThrow();
    await expect(ctx.prisma.ticketPayment.delete({ where: { id: payment.id } })).rejects.toThrow();
  });

  it('enforces permissions', async () => {
    const someone = members[0];
    await c.officer.agent
      .post(`/api/v1/breakfast-meetings/${eventId}/registrations`)
      .send({ memberId: someone })
      .expect(403);
    await c.plainMember.agent.get(`/api/v1/breakfast-meetings/${eventId}`).expect(403);
    await c.plainMember.agent.get(`/api/v1/breakfast-meetings/${eventId}/unpaid`).expect(403);
    const t = await ctx.prisma.breakfastTicket.findFirstOrThrow({
      where: { breakfastEventId: eventId, status: { not: 'cancelled' } },
    });
    await c.membershipLead.agent
      .post(`/api/v1/breakfast-registrations/${t.id}/payments`)
      .send({ amountMinor: 100, method: 'cash' })
      .expect(403);
    const list = await c.membershipLead.agent.get('/api/v1/breakfast-meetings').expect(200);
    expect(list.body.data.map((e: { id: string }) => e.id)).toContain(eventId);
  });

  it('isolates chapters: another chapter sees 404s and cannot use our members', async () => {
    await other.financeLead.agent.get(`/api/v1/breakfast-meetings/${eventId}`).expect(404);
    await other.financeLead.agent
      .post(`/api/v1/breakfast-meetings/${eventId}/registrations`)
      .send({ memberId: members[0] })
      .expect(404);
    const t = await ctx.prisma.breakfastTicket.findFirstOrThrow({
      where: { breakfastEventId: eventId },
    });
    await other.financeLead.agent
      .post(`/api/v1/breakfast-registrations/${t.id}/payments`)
      .send({ amountMinor: 100, method: 'cash' })
      .expect(404);
    const list = await other.financeLead.agent.get('/api/v1/breakfast-meetings').expect(200);
    expect(list.body.data).toHaveLength(0);
  });

  it('closed sales refuse new registrations', async () => {
    await c.financeLead.agent
      .patch(`/api/v1/breakfast-meetings/${eventId}`)
      .send({ salesCloseAt: new Date(Date.now() - 60_000).toISOString() })
      .expect(200);
    const closed = await register(members[0]).expect(409);
    expect(closed.body.error.code).toBe('SALES_CLOSED');
  });
});
