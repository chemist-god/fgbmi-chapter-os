import { randomUUID } from 'crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { makeChapter, setup, teardown, TestContext } from './helpers';

/**
 * Row-level security (DL-020, DL-075): even a query that names no tenant, or names the wrong
 * one, sees and writes only the scoped tenant's rows in the protected tables.
 */
describe('Row-level security (M6: DL-020, DL-075)', () => {
  let ctx: TestContext;
  let prisma: PrismaService;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    prisma = ctx.app.get(PrismaService);
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  const count = async (db: ReturnType<PrismaService['forTenant']>, table: string) =>
    Number((await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM ${table}`))[0].n);

  it('scoped queries run as the restricted role with the tenant set', async () => {
    const [row] = await prisma.forTenant(a.tenant.id).$queryRaw<
      { role: string; tenant: string }[]
    >`SELECT current_user AS role, current_setting('app.tenant_id', true) AS tenant`;
    expect(row).toEqual({ role: 'chapter_app', tenant: a.tenant.id });
  });

  it('an unfiltered raw query sees only its own chapter', async () => {
    const own = await ctx.prisma.member.count({ where: { tenantId: a.tenant.id } });
    const both = await ctx.prisma.member.count({
      where: { tenantId: { in: [a.tenant.id, b.tenant.id] } },
    });
    expect(both).toBeGreaterThan(own);
    expect(await count(prisma.forTenant(a.tenant.id), 'members')).toBe(own);
    const others = await prisma.forTenant(a.tenant.id).$queryRaw<
      { n: bigint }[]
    >`SELECT count(*) AS n FROM members WHERE tenant_id = ${b.tenant.id}::uuid`;
    expect(Number(others[0].n)).toBe(0);
  });

  it('inside a transaction the same holds, and writing into another chapter is refused', async () => {
    await expect(
      prisma.forTenant(a.tenant.id).$transaction(async (tx) => {
        const seen = await tx.$queryRaw<
          { n: bigint }[]
        >`SELECT count(*) AS n FROM members WHERE tenant_id = ${b.tenant.id}::uuid`;
        expect(Number(seen[0].n)).toBe(0);
        await tx.$executeRaw`
          INSERT INTO members (id, tenant_id, member_number, first_name, last_name, status, created_at, updated_at)
          VALUES (${randomUUID()}::uuid, ${b.tenant.id}::uuid, 'X-1', 'Sneaky', 'Insert', 'active', now(), now())`;
      }),
    ).rejects.toThrow(/row-level security/);
    // An update aimed at another chapter's rows touches nothing.
    const updated = await prisma.forTenant(a.tenant.id)
      .$executeRaw`UPDATE members SET first_name = 'Changed' WHERE tenant_id = ${b.tenant.id}::uuid`;
    expect(updated).toBe(0);
  });

  it('every protected table is covered', async () => {
    const tables = [
      'members',
      'member_subscriptions',
      'subscription_payments',
      'breakfast_tickets',
      'ticket_payments',
      'finance_entries',
    ];
    const rows = await ctx.prisma.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
      SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(${tables})`;
    expect(
      rows
        .filter((r) => r.relrowsecurity)
        .map((r) => r.relname)
        .sort(),
    ).toEqual([...tables].sort());
    for (const t of tables) expect(await count(prisma.forTenant(randomUUID()), t)).toBe(0);
  });
});
