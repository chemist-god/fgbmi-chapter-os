import request from 'supertest';
import { randomUUID } from 'crypto';
import { setup, teardown, TestContext } from './helpers';

const SECRET = 'proxy-secret-proxy-secret-proxy-secret';

/** Limits count each visitor, but only the web app may say who that is (DL-084). */
describe('Visitor address from the web app', () => {
  const saved = process.env.PROXY_SECRET;
  let ctx: TestContext;
  beforeAll(async () => {
    process.env.PROXY_SECRET = SECRET;
    ctx = await setup();
  });
  afterAll(async () => {
    if (saved === undefined) delete process.env.PROXY_SECRET;
    else process.env.PROXY_SECRET = saved;
    await teardown(ctx);
  });

  const seenFor = async (headers: Record<string, string>) => {
    const since = new Date();
    const res = await request(ctx.app.getHttpServer())
      .post('/api/v1/auth/login')
      .set(headers)
      .send({ identifier: `${randomUUID()}@example.invalid`, password: 'x' });
    expect(res.status).toBe(401);
    const row = await ctx.prisma.loginFailure.findFirstOrThrow({
      where: { createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
    });
    return { ip: row.ip, left: Number(res.headers['x-ratelimit-remaining']) };
  };

  it('uses the address when the secret matches, and counts visitors separately', async () => {
    const from = (ip: string) => seenFor({ 'x-proxy-secret': SECRET, 'x-client-ip': ip });
    const a1 = await from('203.0.113.1');
    const a2 = await from('203.0.113.1');
    const b1 = await from('2001:db8::7');
    expect([a1.ip, b1.ip]).toEqual(['203.0.113.1', '2001:db8::7']);
    expect(a2.left).toBe(a1.left - 1);
    expect(b1.left).toBe(a1.left);
  });

  it('ignores the address without the right secret, or when it is not an address', async () => {
    const own = (await seenFor({})).ip;
    for (const headers of [
      { 'x-client-ip': '203.0.113.1' },
      { 'x-client-ip': '203.0.113.1', 'x-proxy-secret': 'wrong' },
      { 'x-client-ip': 'not-an-address', 'x-proxy-secret': SECRET },
    ] as Record<string, string>[])
      expect((await seenFor(headers)).ip).toBe(own);
  });
});
