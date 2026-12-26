import { loginAs, makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

describe('Announcements (M5: Brief-2 Module 13; DL-049, DL-074)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let secretary: Awaited<ReturnType<typeof loginAs>>;
  let otherSecretary: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
    const mkSec = async (ch: typeof c) => {
      const s = await makeMember(ctx.prisma, ch.tenant.id, {
        login: true,
        role: 'secretary',
        unitId: ch.root.id,
      });
      return loginAs(ctx.app, s.phone);
    };
    secretary = await mkSec(c);
    otherSecretary = await mkSec(other);
  });
  afterAll(() => teardown(ctx));

  const feed = async (agent: typeof secretary) =>
    (await agent.get('/api/v1/announcements').expect(200)).body.data.map(
      (a: { title: string }) => a.title,
    );

  it('the Secretary drafts, edits and publishes; members see it only once published', async () => {
    const draft = await secretary
      .post('/api/v1/announcements')
      .send({ title: 'Breakfast moved', body: 'This month we meet at <b>the hotel</b>.' })
      .expect(201);
    expect(draft.body).toMatchObject({
      status: 'draft',
      audience: 'all_members',
      publishAt: null,
      author: expect.stringContaining('Test'),
    });
    expect(await feed(c.plainMember.agent)).toEqual([]);
    await c.plainMember.agent.get(`/api/v1/announcements/${draft.body.id}`).expect(404);

    await secretary
      .patch(`/api/v1/announcements/${draft.body.id}`)
      .send({ title: 'Breakfast moved to the hotel' })
      .expect(200);
    const pub = await secretary
      .post(`/api/v1/announcements/${draft.body.id}/publish`)
      .send({})
      .expect(200);
    expect(pub.body).toMatchObject({ status: 'published', scheduled: false });
    expect(await feed(c.plainMember.agent)).toEqual(['Breakfast moved to the hotel']);
    // Stored and returned as plain text; the web never renders it as HTML.
    const one = await c.plainMember.agent.get(`/api/v1/announcements/${draft.body.id}`).expect(200);
    expect(one.body.body).toBe('This month we meet at <b>the hotel</b>.');

    const again = await secretary
      .post(`/api/v1/announcements/${draft.body.id}/publish`)
      .send({})
      .expect(409);
    expect(again.body.error.code).toBe('NOT_A_DRAFT');

    const audit = await ctx.prisma.auditLog.findMany({
      where: { entityId: draft.body.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'announcement.create',
      'announcement.update',
      'announcement.publish',
    ]);
  });

  it('a scheduled notice stays hidden until its time; a past time is refused', async () => {
    const a = await secretary
      .post('/api/v1/announcements')
      .send({ title: 'Annual retreat', body: 'Details soon.' })
      .expect(201);
    const past = await secretary
      .post(`/api/v1/announcements/${a.body.id}/publish`)
      .send({ publishAt: '2020-01-01T00:00:00Z' })
      .expect(400);
    expect(past.body.error.code).toBe('PUBLISH_IN_PAST');
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const res = await secretary
      .post(`/api/v1/announcements/${a.body.id}/publish`)
      .send({ publishAt: later })
      .expect(200);
    expect(res.body.scheduled).toBe(true);
    expect(await feed(c.plainMember.agent)).not.toContain('Annual retreat');
    // Once the time passes it appears.
    await ctx.prisma.announcement.update({
      where: { id: a.body.id },
      data: { publishAt: new Date(Date.now() - 1000) },
    });
    expect(await feed(c.plainMember.agent)).toContain('Annual retreat');
  });

  it('staff notices reach role holders only', async () => {
    const a = await secretary
      .post('/api/v1/announcements')
      .send({ title: 'Leaders meeting', body: 'Thursday 7pm.', audience: 'staff' })
      .expect(201);
    await secretary.post(`/api/v1/announcements/${a.body.id}/publish`).send({}).expect(200);
    expect(await feed(c.financeOfficer.agent)).toContain('Leaders meeting');
    expect(await feed(c.plainMember.agent)).not.toContain('Leaders meeting');
    await c.plainMember.agent.get(`/api/v1/announcements/${a.body.id}`).expect(404);
  });

  it('archiving hides it, is final, and blocks edits', async () => {
    const list = (await secretary.get('/api/v1/announcements?view=manage').expect(200)).body;
    const target = list.data.find(
      (a: { title: string }) => a.title === 'Breakfast moved to the hotel',
    );
    await secretary.post(`/api/v1/announcements/${target.id}/archive`).expect(200);
    expect(await feed(c.plainMember.agent)).not.toContain('Breakfast moved to the hotel');
    const edit = await secretary
      .patch(`/api/v1/announcements/${target.id}`)
      .send({ body: 'Changed' })
      .expect(409);
    expect(edit.body.error.code).toBe('ANNOUNCEMENT_ARCHIVED');
    await secretary.post(`/api/v1/announcements/${target.id}/archive`).expect(409);
    const archived = (
      await secretary.get('/api/v1/announcements?view=manage&status=archived').expect(200)
    ).body;
    expect(archived.meta.total).toBe(1);
  });

  it('only the Secretary writes; others cannot see drafts; chapters are isolated', async () => {
    await c.president.agent
      .post('/api/v1/announcements')
      .send({ title: 'Nope', body: 'x' })
      .expect(403);
    await c.plainMember.agent.get('/api/v1/announcements?view=manage').expect(403);
    const d = await secretary
      .post('/api/v1/announcements')
      .send({ title: 'Secret draft', body: 'x' })
      .expect(201);
    await c.membershipLead.agent.get(`/api/v1/announcements/${d.body.id}`).expect(404);
    await otherSecretary.get(`/api/v1/announcements/${d.body.id}`).expect(404);
    await otherSecretary.post(`/api/v1/announcements/${d.body.id}/publish`).send({}).expect(404);
    expect(await feed(other.plainMember.agent)).toEqual([]);
    const bad = await secretary
      .post('/api/v1/announcements')
      .send({ title: 'Hi', body: '' })
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it("the member dashboard shows the latest notices from the member's feed", async () => {
    const me = (await c.plainMember.agent.get('/api/v1/dashboards/me').expect(200)).body;
    expect(me.announcements.map((a: { title: string }) => a.title)).toEqual(['Annual retreat']);
    const fo = (await c.financeOfficer.agent.get('/api/v1/dashboards/me').expect(200)).body;
    expect(fo.announcements.map((a: { title: string }) => a.title).sort()).toEqual([
      'Annual retreat',
      'Leaders meeting',
    ]);
  });
});
