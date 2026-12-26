import { loginAs, makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

type Agent = Awaited<ReturnType<typeof loginAs>>;

describe('Teams and tasks (M4: DL-048, DL-063; Brief-2 scenarios 8 and 9)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let teamId: string;
  let lead: { id: string; agent: Agent };
  let worker: { id: string; agent: Agent };
  let outsider: { id: string; agent: Agent };
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  const person = async () => {
    const m = await makeMember(ctx.prisma, c.tenant.id, { login: true });
    return { id: m.member.id, agent: await loginAs(ctx.app, m.phone) };
  };

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
    lead = await person();
    worker = await person();
    outsider = await person();
  });
  afterAll(() => teardown(ctx));

  it('scenario 8: the Membership Lead creates a team and staffs it, team lead included', async () => {
    const team = await c.membershipLead.agent
      .post('/api/v1/units')
      .send({ parentId: c.departments.Membership.id, name: 'Welcome Team' })
      .expect(201);
    teamId = team.body.id;
    for (const [memberId, roleKey] of [
      [lead.id, 'team_lead'],
      [worker.id, 'unit_member'],
    ])
      await c.membershipLead.agent
        .post(`/api/v1/units/${teamId}/assignments`)
        .send({ memberId, roleKey })
        .expect(201);
    // The Finance Lead lacks follow-up rights, so cannot hand them out through team_lead.
    await c.financeLead.agent
      .post(`/api/v1/units/${c.departments.Finance.id}/assignments`)
      .send({ memberId: outsider.id, roleKey: 'team_lead' })
      .expect(403);
    await c.president.agent
      .post(`/api/v1/units/${c.departments.Finance.id}/assignments`)
      .send({ memberId: outsider.id, roleKey: 'unit_member' })
      .expect(201);

    const roster = await c.membershipLead.agent
      .get(`/api/v1/units/${c.departments.Membership.id}/assignments?subtree=true`)
      .expect(200);
    const inTeam = roster.body.filter((a: { unitName: string }) => a.unitName === 'Welcome Team');
    expect(inTeam.map((a: { role: { key: string } }) => a.role.key).sort()).toEqual([
      'team_lead',
      'unit_member',
    ]);
    const direct = await c.membershipLead.agent
      .get(`/api/v1/units/${c.departments.Membership.id}/assignments`)
      .expect(200);
    expect(direct.body.some((a: { member: { id: string } }) => a.member.id === worker.id)).toBe(
      false,
    );
  });

  let taskId: string;
  it('scenario 9: the team lead assigns a task to a team member, who works it to review', async () => {
    const res = await lead.agent
      .post('/api/v1/tasks')
      .send({
        unitId: teamId,
        title: 'Call this month’s first-time visitors',
        priority: 'high',
        dueDate: inDays(5),
        assigneeMemberIds: [worker.id],
      })
      .expect(201);
    taskId = res.body.id;
    expect(res.body).toMatchObject({
      status: 'todo',
      priority: 'high',
      unit: { id: teamId },
      assignees: [expect.objectContaining({ id: worker.id })],
      canManage: true,
      overdue: false,
    });

    const mine = await worker.agent.get('/api/v1/tasks?view=mine').expect(200);
    expect(mine.body.data).toEqual([expect.objectContaining({ id: taskId, canManage: false })]);

    await worker.agent
      .post(`/api/v1/tasks/${taskId}/status`)
      .send({ status: 'in_progress' })
      .expect(200);
    await worker.agent
      .post(`/api/v1/tasks/${taskId}/updates`)
      .send({ body: 'Reached 4 of 6 so far' })
      .expect(201);
    const early = await worker.agent
      .post(`/api/v1/tasks/${taskId}/status`)
      .send({ status: 'completed' })
      .expect(409);
    expect(early.body.error.code).toBe('INVALID_TRANSITION');
    await worker.agent
      .post(`/api/v1/tasks/${taskId}/status`)
      .send({ status: 'under_review', note: 'All six called' })
      .expect(200);
    const self = await worker.agent
      .post(`/api/v1/tasks/${taskId}/status`)
      .send({ status: 'completed' })
      .expect(409);
    expect(self.body.error.message).toMatch(/lead/);

    const done = await lead.agent
      .post(`/api/v1/tasks/${taskId}/status`)
      .send({ status: 'completed' })
      .expect(200);
    expect(done.body.status).toBe('completed');
    expect(done.body.completedAt).toBeTruthy();

    const history = await worker.agent.get(`/api/v1/tasks/${taskId}/updates`).expect(200);
    expect(
      history.body.map((u: { kind: string; toStatus: string | null }) => u.toStatus ?? u.kind),
    ).toEqual(['in_progress', 'comment', 'under_review', 'completed']);
    expect(history.body[2]).toMatchObject({ body: 'All six called', fromStatus: 'in_progress' });

    const closed = await lead.agent
      .patch(`/api/v1/tasks/${taskId}`)
      .send({ title: 'Renamed' })
      .expect(409);
    expect(closed.body.error.code).toBe('TASK_CLOSED');
  });

  it('assigning someone outside the unit subtree is 422', async () => {
    for (const who of [outsider.id, c.financeOfficer.member.id, c.plainMember.member.id]) {
      const res = await lead.agent
        .post('/api/v1/tasks')
        .send({ unitId: teamId, title: 'Welcome pack', assigneeMemberIds: [who] })
        .expect(422);
      expect(res.body.error).toMatchObject({
        code: 'ASSIGNEE_OUTSIDE_UNIT',
        details: { memberIds: [who] },
      });
    }
    const t = await lead.agent
      .post('/api/v1/tasks')
      .send({ unitId: teamId, title: 'Welcome pack' })
      .expect(201);
    await lead.agent
      .put(`/api/v1/tasks/${t.body.id}/assignees`)
      .send({ memberIds: [worker.id, outsider.id] })
      .expect(422);
    const ok = await lead.agent
      .put(`/api/v1/tasks/${t.body.id}/assignees`)
      .send({ memberIds: [worker.id, lead.id] })
      .expect(200);
    expect(ok.body.assignees).toHaveLength(2);
    const removed = await lead.agent
      .put(`/api/v1/tasks/${t.body.id}/assignees`)
      .send({ memberIds: [lead.id] })
      .expect(200);
    expect(removed.body.assignees.map((a: { id: string }) => a.id)).toEqual([lead.id]);
    await worker.agent.get(`/api/v1/tasks/${t.body.id}`).expect(404);
  });

  it('a lead cannot see or touch tasks of a sibling department', async () => {
    const finance = await c.financeLead.agent
      .post('/api/v1/tasks')
      .send({ unitId: c.departments.Finance.id, title: 'Reconcile the breakfast cash box' })
      .expect(201);
    await c.membershipLead.agent.get(`/api/v1/tasks/${finance.body.id}`).expect(404);
    await lead.agent.get(`/api/v1/tasks/${finance.body.id}`).expect(404);
    await c.membershipLead.agent
      .post(`/api/v1/tasks/${finance.body.id}/status`)
      .send({ status: 'cancelled' })
      .expect(404);
    await c.membershipLead.agent
      .get(`/api/v1/tasks?view=unit&unitId=${c.departments.Finance.id}`)
      .expect(403);
    await c.membershipLead.agent
      .post('/api/v1/tasks')
      .send({ unitId: c.departments.Finance.id, title: 'Sneaky' })
      .expect(403);
    const mlTree = await c.membershipLead.agent.get('/api/v1/tasks?view=subtree').expect(200);
    const ids = mlTree.body.data.map((t: { id: string }) => t.id);
    expect(ids).toContain(taskId); // the team's task, below Membership
    expect(ids).not.toContain(finance.body.id);
    // The team lead sees only their team, not the rest of Membership.
    const ml = await c.membershipLead.agent
      .post('/api/v1/tasks')
      .send({ unitId: c.departments.Membership.id, title: 'Plan the membership drive' })
      .expect(201);
    await lead.agent.get(`/api/v1/tasks/${ml.body.id}`).expect(404);
    // The President oversees everything.
    const all = await c.president.agent.get('/api/v1/tasks?view=subtree&pageSize=100').expect(200);
    expect(all.body.data.map((t: { id: string }) => t.id)).toEqual(
      expect.arrayContaining([finance.body.id, ml.body.id, taskId]),
    );
    await other.president.agent.get(`/api/v1/tasks/${finance.body.id}`).expect(404);
  });

  it('overdue and the departmental summary', async () => {
    const t = await lead.agent
      .post('/api/v1/tasks')
      .send({ unitId: teamId, title: 'Chase the printer', assigneeMemberIds: [worker.id] })
      .expect(201);
    await ctx.prisma.task.update({
      where: { id: t.body.id },
      data: { dueDate: new Date(`${inDays(-2)}T00:00:00Z`) },
    });
    const overdue = await worker.agent.get('/api/v1/tasks?view=mine&state=overdue').expect(200);
    expect(overdue.body.data).toEqual([expect.objectContaining({ id: t.body.id, overdue: true })]);

    const past = await lead.agent
      .post('/api/v1/tasks')
      .send({ unitId: teamId, title: 'Too late', dueDate: inDays(-1) })
      .expect(400);
    expect(past.body.error.code).toBe('DUE_DATE_PAST');

    const summary = await c.membershipLead.agent.get('/api/v1/tasks/summary').expect(200);
    const team = summary.body.find((r: { unit: { id: string } }) => r.unit.id === teamId);
    expect(team).toMatchObject({ unit: { depth: 1 }, overdue: 1 });
    expect(team.counts).toMatchObject({ completed: 1, todo: 2 });
    expect(summary.body[0].unit).toMatchObject({ id: c.departments.Membership.id, depth: 0 });
    expect(
      summary.body.some((r: { unit: { id: string } }) => r.unit.id === c.departments.Finance.id),
    ).toBe(false);
    await worker.agent.get('/api/v1/tasks/summary').expect(403);
  });

  it('task history is append-only in the database', async () => {
    const u = await ctx.prisma.taskUpdate.findFirstOrThrow({ where: { taskId } });
    await expect(
      ctx.prisma.taskUpdate.update({ where: { id: u.id }, data: { body: 'edited' } }),
    ).rejects.toThrow();
    await expect(ctx.prisma.taskUpdate.delete({ where: { id: u.id } })).rejects.toThrow();
  });

  it('department membership report lists the subtree with roles', async () => {
    const res = await c.membershipLead.agent
      .get(
        `/api/v1/reports/department-membership?unitId=${c.departments.Membership.id}&current=yes`,
      )
      .expect(200);
    const rows = res.body.rows as { unit: string; role: string; name: string }[];
    expect(rows.map((r) => r.unit)).toEqual(expect.arrayContaining(['Membership', 'Welcome Team']));
    expect(rows.find((r) => r.role === 'Team Lead')).toMatchObject({ unit: 'Welcome Team' });
    expect(rows.some((r) => r.unit === 'Finance')).toBe(false);
  });
});
