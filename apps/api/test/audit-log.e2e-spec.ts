import { makeChapter, setup, teardown, TestContext, uniquePhone } from './helpers';

describe('Audit log (M1)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;
  let memberId: string;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
    const m = await a.membershipLead.agent
      .post('/api/v1/members')
      .send({ firstName: 'Kwame', lastName: 'Asante', phone: uniquePhone() })
      .expect(201);
    memberId = m.body.id;
    await a.membershipLead.agent
      .patch(`/api/v1/members/${memberId}`)
      .send({ profession: 'Engineer' })
      .expect(200);
    await a.membershipLead.agent.post(`/api/v1/members/${memberId}/cards`).expect(201);
  });
  afterAll(() => teardown(ctx));

  const list = (qs: string) => a.president.agent.get(`/api/v1/audit-logs${qs}`);

  it('lists newest first with the actor named', async () => {
    const res = await list(`?entityId=${memberId}`).expect(200);
    expect(res.body.data.map((r: { action: string }) => r.action)).toEqual([
      'member.update',
      'member.create',
    ]);
    expect(res.body.data[0].actor).toMatchObject({
      name: `${a.membershipLead.member.firstName} ${a.membershipLead.member.lastName}`,
      memberId: a.membershipLead.member.id,
    });
    expect(res.body.data[0]).not.toHaveProperty('ip');
    expect(res.body.data[0]).not.toHaveProperty('tenantId');
  });

  it('filters by exact action, action prefix, actor and day', async () => {
    const exact = await list('?action=member.update').expect(200);
    expect(exact.body.data.every((r: { action: string }) => r.action === 'member.update')).toBe(
      true,
    );
    const prefix = await list('?action=card.').expect(200);
    expect(prefix.body.data.length).toBeGreaterThan(0);
    expect(prefix.body.data.every((r: { action: string }) => r.action.startsWith('card.'))).toBe(
      true,
    );
    const byActor = await list(`?actorUserId=${a.president.member.userId}`).expect(200);
    expect(byActor.body.meta.total).toBe(0);

    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date());
    const day = await list(`?from=${today}&to=${today}&entityId=${memberId}`).expect(200);
    expect(day.body.meta.total).toBe(2);
    const past = await list(`?to=2020-01-01&entityId=${memberId}`).expect(200);
    expect(past.body.meta.total).toBe(0);
    await list(`?from=${today}&to=2020-01-01`).expect(400);
    await list('?action=DROP TABLE').expect(400);
  });

  it('is for the presidency only, and never shows another chapter', async () => {
    for (const who of [a.membershipLead, a.financeLead, a.officer, a.plainMember])
      await who.agent.get('/api/v1/audit-logs').expect(403);
    const other = await b.president.agent
      .get(`/api/v1/audit-logs?entityId=${memberId}`)
      .expect(200);
    expect(other.body.meta.total).toBe(0);
  });
});
