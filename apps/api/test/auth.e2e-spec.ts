import request from 'supertest';
import {
  loginAs,
  makeChapter,
  makeMember,
  PASSWORD,
  setup,
  teardown,
  TestContext,
} from './helpers';

describe('Auth', () => {
  let ctx: TestContext;
  let chapter: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    chapter = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  it('logs in with a local-format phone number and sets httpOnly cookies', async () => {
    const local = chapter.president.phone.replace('+233', '0');
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: local, password: PASSWORD })
      .expect(200);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(cookies.some((c) => c.startsWith('access_token=') && c.includes('HttpOnly'))).toBe(true);
    expect(
      cookies.some((c) => c.startsWith('refresh_token=') && c.includes('Path=/api/v1/auth')),
    ).toBe(true);
  });

  it('rejects a wrong password with the standard error shape', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: chapter.president.phone, password: 'wrong-password' })
      .expect(401);
    expect(res.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(res.body.error.requestId).toBeDefined();
  });

  it('limits failed logins per phone number, whichever format is typed, and clears on success', async () => {
    const { phone } = await makeMember(ctx.prisma, chapter.tenant.id, { login: true });
    const local = phone.replace('+233', '0');
    const attempt = (identifier: string, password: string) =>
      request(ctx.app.getHttpServer()).post('/api/v1/auth/login').send({ identifier, password });

    // One success first proves a success clears nothing it shouldn't; then fail up to the limit.
    await attempt(phone, PASSWORD).expect(200);
    for (let i = 0; i < 10; i++) await attempt(i % 2 ? phone : local, 'wrong').expect(401);
    const blocked = await attempt(phone, PASSWORD).expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    // Other accounts are unaffected; unknown accounts are limited the same way (no enumeration).
    await attempt(chapter.officer.phone, PASSWORD).expect(200);
    const ghost = `+23320${String(Date.now()).slice(-7)}`;
    for (let i = 0; i < 10; i++) await attempt(ghost, 'wrong').expect(401);
    await attempt(ghost, 'wrong').expect(429);

    // Nothing stored reveals the phone number.
    const rows = await ctx.prisma.loginFailure.findMany({
      take: 50,
      orderBy: { createdAt: 'desc' },
    });
    expect(rows.every((r) => !r.identifierHash.includes(phone.slice(4)))).toBe(true);

    // Once the window has passed, the right password works and the counter resets.
    await ctx.prisma.loginFailure.updateMany({
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
    await attempt(local, PASSWORD).expect(200);
  });

  it('validates input with field-level errors', async () => {
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: '' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['identifier', 'password']),
    );
  });

  it('refuses unauthenticated requests', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/api/v1/members').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('returns the effective permissions in /auth/me', async () => {
    const res = await chapter.officer.agent.get('/api/v1/auth/me').expect(200);
    expect(res.body.permissions).toContain('attendance.record');
    expect(res.body.permissions).not.toContain('members.create');
    expect(res.body.permissions).toContain('self.read_profile');
    expect(res.body.tenant.id).toBe(chapter.tenant.id);
  });

  it('rotates refresh tokens and revokes the family when an old token is reused', async () => {
    const agent = await loginAs(ctx.app, chapter.membershipLead.phone);
    const first = await agent.post('/api/v1/auth/refresh').expect(200);
    const oldRefresh = ([] as string[])
      .concat(first.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('refresh_token='))!;
    expect(oldRefresh).toBeDefined();

    // Rotate again so `oldRefresh` becomes a revoked token, then age its revocation past the grace window.
    await agent.post('/api/v1/auth/refresh').expect(200);
    await ctx.prisma.session.updateMany({
      where: { revokedAt: { not: null }, user: { phone: chapter.membershipLead.phone } },
      data: { revokedAt: new Date(Date.now() - 60_000) },
    });

    const stolen = oldRefresh.split(';')[0];
    const reuse = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', stolen)
      .expect(401);
    expect(reuse.body.error.code).toBe('REFRESH_REUSED');

    // The legitimate agent's current token belongs to the same family, so it is revoked too.
    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('issues a single-use invitation link that creates a login', async () => {
    const { member } = await (async () => {
      const m = await ctx.prisma.member.create({
        data: {
          tenantId: chapter.tenant.id,
          memberNumber: `INV-${Date.now()}`,
          firstName: 'Invited',
          lastName: 'Person',
          phone: '+233209998877',
        },
      });
      return { member: m };
    })();
    const inv = await chapter.president.agent
      .post('/api/v1/auth/invitations')
      .send({ memberId: member.id })
      .expect(201);
    const token = inv.body.link.split('/accept-invite/')[1];
    const server = ctx.app.getHttpServer();
    await request(server).get(`/api/v1/auth/invitations/${token}`).expect(200);
    await request(server)
      .post(`/api/v1/auth/invitations/${token}/accept`)
      .send({ password: 'NewPassword1!' })
      .expect(200);
    await request(server)
      .post(`/api/v1/auth/invitations/${token}/accept`)
      .send({ password: 'NewPassword1!' })
      .expect(410);
    await loginAs(ctx.app, '0209998877', 'NewPassword1!');
  });

  it('only users with users.invite can create invitations', async () => {
    await chapter.officer.agent
      .post('/api/v1/auth/invitations')
      .send({ memberId: chapter.plainMember.member.id, purpose: 'reset' })
      .expect(403);
  });
});
