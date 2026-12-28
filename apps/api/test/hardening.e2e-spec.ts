import request from 'supertest';
import {
  loginAs,
  makeChapter,
  makeMember,
  PASSWORD,
  setup,
  teardown,
  TestContext,
  uniquePhone,
} from './helpers';

/** Regressions for the pre-launch review (DL-079 to DL-082): sessions, link rights, payment races. */
describe('Hardening', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  const http = () => request(ctx.app.getHttpServer());
  const cookiesOf = (res: request.Response) =>
    (res.headers['set-cookie'] as unknown as string[]).map((x) => x.split(';')[0]);
  const login = (identifier: string, password = PASSWORD) =>
    http().post('/api/v1/auth/login').send({ identifier, password });
  const member = (opts: Parameters<typeof makeMember>[2] = {}) =>
    makeMember(ctx.prisma, c.tenant.id, opts);

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  describe('sessions', () => {
    it('logout stops the access token at once, not when it expires', async () => {
      const { phone } = await member({ login: true });
      const cookies = cookiesOf(await login(phone).expect(200));
      await http().get('/api/v1/auth/me').set('Cookie', cookies).expect(200);
      await http().post('/api/v1/auth/logout').set('Cookie', cookies).expect(200);
      await http().get('/api/v1/auth/me').set('Cookie', cookies).expect(401);
    });

    it('keeps an access token working after its session was rotated in another tab', async () => {
      const { phone } = await member({ login: true });
      const cookies = cookiesOf(await login(phone).expect(200));
      await http().post('/api/v1/auth/refresh').set('Cookie', cookies).expect(200);
      await http().get('/api/v1/auth/me').set('Cookie', cookies).expect(200);
    });

    it('rotates a refresh token once when several tabs refresh together', async () => {
      const { phone, member: m } = await member({ login: true });
      const cookies = cookiesOf(await login(phone).expect(200));
      const results = await Promise.all(
        [1, 2, 3, 4].map(() => http().post('/api/v1/auth/refresh').set('Cookie', cookies)),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      for (const r of results.filter((x) => x.status !== 200))
        expect(r.body.error.code).toBe('REFRESH_RACE');
      const live = await ctx.prisma.session.count({
        where: { userId: m.userId!, revokedAt: null },
      });
      expect(live).toBe(1);
    });

    it('an archived member loses access, and gets it back when reinstated', async () => {
      const { phone, member: m } = await member({ login: true });
      const agent = await loginAs(ctx.app, phone);
      await agent.get('/api/v1/auth/me').expect(200);
      const setStatus = (status: string) =>
        c.membershipLead.agent
          .post(`/api/v1/members/${m.id}/status`)
          .send({ status, reason: 'Left the chapter' })
          .expect(200);
      await setStatus('archived');
      await agent.get('/api/v1/auth/me').expect(401);
      const refused = await login(phone).expect(403);
      expect(refused.body.error.code).toBe('MEMBERSHIP_INACTIVE');
      // A wrong password still says nothing about the account.
      await login(phone, 'wrong-password').expect(401);
      await setStatus('active');
      await login(phone).expect(200);
    });
  });

  describe('invitation and reset links', () => {
    const link = (agent: typeof c.president.agent, memberId: string, purpose = 'reset') =>
      agent.post('/api/v1/auth/invitations').send({ memberId, purpose });
    const tokenOf = (res: request.Response) => res.body.link.split('/accept-invite/')[1] as string;

    it('nobody can take over an account with more rights than their own', async () => {
      for (const lead of [c.membershipLead, c.financeLead]) {
        const res = await link(lead.agent, c.president.member.id).expect(403);
        expect(res.body.error.code).toBe('LINK_ABOVE_OWN_RIGHTS');
      }
      await link(c.membershipLead.agent, c.financeOfficer.member.id).expect(403);
      await link(c.financeLead.agent, c.membershipLead.member.id).expect(403);
      // The same rule for a first login: the role is already waiting for whoever opens the link.
      const { member: incoming } = await member({ role: 'president', unitId: c.root.id });
      await link(c.membershipLead.agent, incoming.id, 'invite').expect(403);
    });

    it('leads can still help their own team and ordinary members; the President anyone', async () => {
      await link(c.membershipLead.agent, c.officer.member.id).expect(201);
      await link(c.membershipLead.agent, c.plainMember.member.id).expect(201);
      await link(c.financeLead.agent, c.financeOfficer.member.id).expect(201);
      await link(c.president.agent, c.financeLead.member.id).expect(201);
    });

    it('a new link replaces the earlier one', async () => {
      const { member: m } = await member();
      const first = tokenOf(await link(c.president.agent, m.id, 'invite').expect(201));
      const second = tokenOf(await link(c.president.agent, m.id, 'invite').expect(201));
      await http().get(`/api/v1/auth/invitations/${first}`).expect(410);
      await http().get(`/api/v1/auth/invitations/${second}`).expect(200);
    });

    it('a reset clears the failed-login limit so the new password works at once', async () => {
      const { phone, member: m } = await member({ login: true });
      for (let i = 0; i < 10; i++) await login(phone, 'wrong-password').expect(401);
      await login(phone).expect(429);
      const token = tokenOf(await link(c.president.agent, m.id).expect(201));
      await http()
        .post(`/api/v1/auth/invitations/${token}/accept`)
        .send({ password: 'A-new-password-1' })
        .expect(200);
      await login(phone, 'A-new-password-1').expect(200);
    });
  });

  describe('login details follow the member record', () => {
    const patch = (id: string, body: object) =>
      c.membershipLead.agent.patch(`/api/v1/members/${id}`).send(body);

    it('a changed phone number is the one to log in with', async () => {
      const { phone, member: m } = await member({ login: true });
      const next = uniquePhone();
      await patch(m.id, { phone: next }).expect(200);
      await login(next).expect(200);
      await login(phone).expect(401);
    });

    it('refuses to strand a login or take one that belongs to someone else', async () => {
      const { member: m } = await member({ login: true });
      const none = await patch(m.id, { phone: '' }).expect(409);
      expect(none.body.error.code).toBe('LOGIN_NEEDS_IDENTIFIER');
      const used = uniquePhone();
      await ctx.prisma.user.create({ data: { phone: used } });
      const taken = await patch(m.id, { phone: used }).expect(409);
      expect(taken.body.error.code).toBe('IDENTIFIER_IN_USE');
    });
  });

  describe('payments recorded at the same moment', () => {
    const N = 12;
    const pay = (url: string) =>
      Promise.all(
        Array.from({ length: N }, () =>
          c.financeOfficer.agent.post(url).send({ amountMinor: 100, method: 'cash' }),
        ),
      );

    it('all count towards the dues', async () => {
      const { member: m } = await member();
      const plan = await ctx.prisma.subscriptionPlan.create({
        data: { tenantId: c.tenant.id, name: 'Race', amountMinor: 10_000, period: 'annual' },
      });
      const sub = await ctx.prisma.memberSubscription.create({
        data: {
          tenantId: c.tenant.id,
          memberId: m.id,
          planId: plan.id,
          periodStart: new Date('2026-01-01'),
          periodEnd: new Date('2026-12-31'),
          amountDueMinor: 10_000,
        },
      });
      const res = await pay(`/api/v1/subscriptions/${sub.id}/payments`);
      expect(res.map((r) => r.status)).toEqual(Array(N).fill(201));
      const after = await ctx.prisma.memberSubscription.findUniqueOrThrow({
        where: { id: sub.id },
      });
      expect(after.amountPaidMinor).toBe(N * 100);
    });

    it('all count towards a breakfast ticket', async () => {
      const { member: m } = await member();
      const base = { tenantId: c.tenant.id };
      const meeting = await ctx.prisma.meeting.create({
        data: { ...base, type: 'breakfast', meetingDate: new Date('2027-01-30') },
      });
      const event = await ctx.prisma.breakfastEvent.create({
        data: { ...base, meetingId: meeting.id },
      });
      const type = await ctx.prisma.ticketType.create({
        data: { ...base, breakfastEventId: event.id, name: 'Standard', priceMinor: 10_000 },
      });
      const ticket = await ctx.prisma.breakfastTicket.create({
        data: {
          ...base,
          breakfastEventId: event.id,
          ticketTypeId: type.id,
          memberId: m.id,
          amountDueMinor: 10_000,
        },
      });
      const res = await pay(`/api/v1/breakfast-registrations/${ticket.id}/payments`);
      expect(res.map((r) => r.status)).toEqual(Array(N).fill(201));
      const after = await ctx.prisma.breakfastTicket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      expect(after.amountPaidMinor).toBe(N * 100);
    });
  });
});
