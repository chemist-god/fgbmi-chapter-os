import { makeChapter, setup, teardown, TestContext, uniquePhone } from './helpers';

describe('Membership status workflow (DL-035) and profile fields (DL-036)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  const register = async (body: Record<string, unknown> = {}) => {
    const res = await a.membershipLead.agent
      .post('/api/v1/members')
      .send({ firstName: 'Ama', lastName: 'Mensah', phone: uniquePhone(), ...body })
      .expect(201);
    return res.body as { id: string; status: string };
  };
  const changeStatus = (id: string, body: Record<string, unknown>) =>
    a.membershipLead.agent.post(`/api/v1/members/${id}/status`).send(body);

  it('registers as pending and records the first history row', async () => {
    const m = await register({ status: 'pending', joinDate: '2026-12-01' });
    expect(m.status).toBe('pending');
    const h = await a.membershipLead.agent
      .get(`/api/v1/members/${m.id}/status-history`)
      .expect(200);
    expect(h.body).toHaveLength(1);
    expect(h.body[0]).toMatchObject({
      fromStatus: null,
      toStatus: 'pending',
      effectiveDate: '2026-12-01',
      reason: 'Registered',
    });
  });

  it('only allows pending or active as a starting status', async () => {
    await a.membershipLead.agent
      .post('/api/v1/members')
      .send({ firstName: 'Kofi', lastName: 'Boateng', status: 'suspended' })
      .expect(400);
  });

  it('refuses a status change through a plain edit', async () => {
    const m = await register();
    await a.membershipLead.agent
      .patch(`/api/v1/members/${m.id}`)
      .send({ status: 'archived' })
      .expect(400);
    const after = await a.membershipLead.agent.get(`/api/v1/members/${m.id}`).expect(200);
    expect(after.body.status).toBe('active');
  });

  it('approves a pending member, with history and audit rows', async () => {
    const m = await register({ status: 'pending' });
    const res = await changeStatus(m.id, {
      status: 'active',
      reason: 'Approved at exec meeting',
      effectiveDate: '2026-12-10',
    }).expect(200);
    expect(res.body.status).toBe('active');

    const h = await a.membershipLead.agent.get(`/api/v1/members/${m.id}/status-history`);
    expect(h.body[0]).toMatchObject({
      fromStatus: 'pending',
      toStatus: 'active',
      effectiveDate: '2026-12-10',
      reason: 'Approved at exec meeting',
    });
    const audit = await ctx.prisma.auditLog.findMany({
      where: { entityId: m.id, action: 'member.status_change' },
    });
    expect(audit).toHaveLength(1);
  });

  it('refuses a transition the workflow does not allow, and changes nothing', async () => {
    const m = await register();
    await changeStatus(m.id, { status: 'transferred', reason: 'Moved to Kumasi chapter' }).expect(
      200,
    );
    const res = await changeStatus(m.id, { status: 'active', reason: 'Back' }).expect(409);
    expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    expect(res.body.error.details).toMatchObject({ from: 'transferred', allowed: ['archived'] });
    const rows = await ctx.prisma.membershipStatusHistory.count({ where: { memberId: m.id } });
    expect(rows).toBe(2); // registered + transferred
  });

  it('refuses a no-op change and a missing reason', async () => {
    const m = await register();
    const same = await changeStatus(m.id, { status: 'active', reason: 'Still here' }).expect(409);
    expect(same.body.error.code).toBe('STATUS_UNCHANGED');
    await changeStatus(m.id, { status: 'suspended' }).expect(400);
    await changeStatus(m.id, { status: 'suspended', reason: '' }).expect(400);
  });

  it('suspends and reinstates', async () => {
    const m = await register();
    await changeStatus(m.id, { status: 'suspended', reason: 'Pending review' }).expect(200);
    await changeStatus(m.id, { status: 'active', reason: 'Review closed' }).expect(200);
    const h = await a.membershipLead.agent.get(`/api/v1/members/${m.id}/status-history`);
    expect(h.body.map((r: { toStatus: string }) => r.toStatus)).toEqual([
      'active',
      'suspended',
      'active',
    ]);
  });

  it('archived members leave the default list and can be reinstated with a reason', async () => {
    const m = await register({ firstName: 'Archivable' });
    await a.membershipLead.agent.post(`/api/v1/members/${m.id}/archive`).expect(200);
    const list = await a.membershipLead.agent
      .get('/api/v1/members?search=Archivable&pageSize=100')
      .expect(200);
    expect(list.body.data.map((x: { id: string }) => x.id)).not.toContain(m.id);
    const active = await a.membershipLead.agent
      .get('/api/v1/members?status=active&pageSize=100')
      .expect(200);
    expect(active.body.data.map((x: { id: string }) => x.id)).not.toContain(m.id);

    await changeStatus(m.id, { status: 'active', reason: 'Rejoined' }).expect(200);
  });

  it('only roles with members.change_status may change status', async () => {
    const m = await register();
    for (const who of [a.officer, a.president, a.financeLead, a.plainMember]) {
      await who.agent
        .post(`/api/v1/members/${m.id}/status`)
        .send({ status: 'inactive', reason: 'Not attending' })
        .expect(403);
    }
  });

  it('another chapter cannot change status or read the history (404)', async () => {
    const m = await register();
    await b.membershipLead.agent
      .post(`/api/v1/members/${m.id}/status`)
      .send({ status: 'inactive', reason: 'Not attending' })
      .expect(404);
    await b.membershipLead.agent.get(`/api/v1/members/${m.id}/status-history`).expect(404);
  });

  it('the database refuses to edit a history row', async () => {
    const m = await register();
    await expect(
      ctx.prisma.membershipStatusHistory.updateMany({
        where: { memberId: m.id },
        data: { reason: 'rewritten' },
      }),
    ).rejects.toThrow(/append-only/);
  });

  it('stores address (sensitive) and professional category (basic)', async () => {
    const m = await register({
      residentialAddress: 'East Legon, Accra',
      professionalCategory: 'Finance',
    });
    const lead = await a.membershipLead.agent.get(`/api/v1/members/${m.id}`).expect(200);
    expect(lead.body).toMatchObject({
      residentialAddress: 'East Legon, Accra',
      professionalCategory: 'Finance',
    });
    const fin = await a.financeLead.agent.get(`/api/v1/members/${m.id}`).expect(200);
    expect(fin.body.professionalCategory).toBe('Finance');
    expect(fin.body.residentialAddress).toBeUndefined();
  });
});
