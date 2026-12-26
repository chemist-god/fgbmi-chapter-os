import { randomUUID } from 'crypto';
import { AuthService } from '../src/auth/auth.service';
import { assertValidParent, provisionStructureTenant } from '../src/tenancy/provision';
import {
  loginAs,
  makeChapter,
  PASSWORD,
  setup,
  teardown,
  TestContext,
  uniquePhone,
} from './helpers';

const slug = (p: string) => `${p}-${randomUUID().slice(0, 8)}`;

describe('Organisation hierarchy (DL-031)', () => {
  let ctx: TestContext;
  let admin: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    ctx = await setup();
    const phone = uniquePhone();
    await ctx.prisma.user.create({
      data: {
        phone,
        isPlatformAdmin: true,
        passwordHash: await AuthService.hashPassword(PASSWORD),
      },
    });
    admin = await loginAs(ctx.app, phone);
  });
  afterAll(() => teardown(ctx));

  const create = (body: Record<string, unknown>) =>
    admin.post('/api/v1/platform/tenants').send(body);

  it('builds organisation › country › region › chapter', async () => {
    const org = await create({ name: 'Org Test', slug: slug('org'), level: 'organization' });
    expect(org.status).toBe(201);
    expect(org.body).toMatchObject({ level: 'organization', memberNumberPrefix: null });
    const country = await create({
      name: 'Country Test',
      slug: slug('ctry'),
      level: 'country',
      parentTenantId: org.body.id,
    }).expect(201);
    const region = await create({
      name: 'Region Test',
      slug: slug('reg'),
      level: 'region',
      parentTenantId: country.body.id,
    }).expect(201);
    const chapter = await create({
      name: 'Chapter Test',
      slug: slug('chap'),
      parentTenantId: region.body.id,
      memberNumberPrefix: 'CHT',
    }).expect(201);
    expect(chapter.body).toMatchObject({ level: 'chapter', parentTenantId: region.body.id });
    // Only the chapter gets a unit tree.
    expect(await ctx.prisma.orgUnit.count({ where: { tenantId: chapter.body.id } })).toBe(5);
    expect(await ctx.prisma.orgUnit.count({ where: { tenantId: region.body.id } })).toBe(0);
  });

  it('refuses a parent at the same level or below', async () => {
    const region = await create({ name: 'Region Two', slug: slug('reg'), level: 'region' }).expect(
      201,
    );
    const res = await create({
      name: 'Country Under Region',
      slug: slug('ctry'),
      level: 'country',
      parentTenantId: region.body.id,
    }).expect(400);
    expect(res.body.error.code).toBe('INVALID_PARENT');
    expect(() => assertValidParent('chapter', 'chapter')).toThrow();
    expect(() => assertValidParent('region', 'organization')).not.toThrow();
  });

  it('refuses an unknown parent and a chapter without a prefix', async () => {
    const res = await create({
      name: 'Orphan Chapter',
      slug: slug('chap'),
      parentTenantId: randomUUID(),
      memberNumberPrefix: 'ORP',
    }).expect(400);
    expect(res.body.error.code).toBe('INVALID_PARENT');
    await create({ name: 'No Prefix', slug: slug('chap') }).expect(400);
  });

  it('lets only chapters hold members and units (database triggers)', async () => {
    const region = await provisionStructureTenant(ctx.prisma, {
      name: 'Region Three',
      slug: slug('reg'),
      level: 'region',
    });
    await expect(
      ctx.prisma.member.create({
        data: { tenantId: region.id, memberNumber: 'X-1', firstName: 'A', lastName: 'B' },
      }),
    ).rejects.toThrow(/chapter/i);
    await expect(
      ctx.prisma.orgUnit.create({
        data: { tenantId: region.id, name: 'Unit', type: 'chapter', path: '/x/' },
      }),
    ).rejects.toThrow(/chapter/i);
  });

  it('keeps the platform route closed to chapter users', async () => {
    const c = await makeChapter(ctx.prisma, ctx.app);
    await c.president.agent
      .post('/api/v1/platform/tenants')
      .send({ name: 'Sneaky', slug: slug('x'), level: 'organization' })
      .expect(403);
  });
});

describe('Chapter settings (DL-031, M1)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  it('returns defaults and the chapter details to the president', async () => {
    const res = await a.president.agent.get('/api/v1/settings').expect(200);
    expect(res.body.settings).toEqual({
      'payments.require_verification': false,
      'attendance.absentee_threshold': 3,
    });
    expect(res.body.chapter).toMatchObject({
      id: a.tenant.id,
      memberNumberPrefix: 'TST',
      timezone: 'Africa/Accra',
    });
    expect(res.body.chapter.hierarchy.at(-1)).toMatchObject({ id: a.tenant.id, level: 'chapter' });
  });

  it('is closed to everyone outside the presidency', async () => {
    for (const who of [a.membershipLead, a.financeLead, a.officer, a.plainMember]) {
      await who.agent.get('/api/v1/settings').expect(403);
      await who.agent
        .patch('/api/v1/settings')
        .send({ 'attendance.absentee_threshold': 5 })
        .expect(403);
    }
  });

  it('validates values and refuses unknown keys', async () => {
    for (const body of [
      { 'attendance.absentee_threshold': 0 },
      { 'attendance.absentee_threshold': 13 },
      { 'attendance.absentee_threshold': 2.5 },
      { 'attendance.absentee_threshold': '4' },
      { 'made.up': true },
    ])
      await a.president.agent.patch('/api/v1/settings').send(body).expect(400);
  });

  it('saves a change with an audit row, and leaves other chapters alone', async () => {
    const res = await a.president.agent
      .patch('/api/v1/settings')
      .send({ 'attendance.absentee_threshold': 5 })
      .expect(200);
    expect(res.body.settings['attendance.absentee_threshold']).toBe(5);
    const audit = await ctx.prisma.auditLog.findFirst({
      where: { tenantId: a.tenant.id, action: 'settings.update' },
    });
    expect(audit).toMatchObject({
      actorUserId: expect.any(String),
      before: { 'attendance.absentee_threshold': 3 },
      after: { 'attendance.absentee_threshold': 5 },
    });
    const other = await b.president.agent.get('/api/v1/settings').expect(200);
    expect(other.body.settings['attendance.absentee_threshold']).toBe(3);

    // Saving the same value again changes nothing and writes no audit row.
    await a.president.agent
      .patch('/api/v1/settings')
      .send({ 'attendance.absentee_threshold': 5 })
      .expect(200);
    expect(
      await ctx.prisma.auditLog.count({
        where: { tenantId: a.tenant.id, action: 'settings.update' },
      }),
    ).toBe(1);
  });

  it('drives the absentee report when no threshold is asked for', async () => {
    const def = await a.president.agent.get('/api/v1/analytics/attendance/absentees').expect(200);
    expect(def.body.consecutive).toBe(5);
    const asked = await a.president.agent
      .get('/api/v1/analytics/attendance/absentees?consecutive=2')
      .expect(200);
    expect(asked.body.consecutive).toBe(2);
    const other = await b.president.agent.get('/api/v1/analytics/attendance/absentees').expect(200);
    expect(other.body.consecutive).toBe(3);
  });
});
