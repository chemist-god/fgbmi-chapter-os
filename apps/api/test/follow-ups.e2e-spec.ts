import { loginAs, makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

const NOTE = 'Spoke to him; he will pay at the next breakfast';

describe('Follow-ups (M3: DL-047; Brief-2 scenario 7)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let officer2: { member: { id: string }; agent: Awaited<ReturnType<typeof loginAs>> };
  const subjects: string[] = [];
  let next = 0;
  const subject = () => subjects[next++];
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
    const o2 = await makeMember(ctx.prisma, c.tenant.id, {
      login: true,
      role: 'membership_officer',
      unitId: c.departments.Membership.id,
    });
    officer2 = { member: o2.member, agent: await loginAs(ctx.app, o2.phone) };
    for (let i = 0; i < 10; i++)
      subjects.push((await makeMember(ctx.prisma, c.tenant.id)).member.id);
  });
  afterAll(() => teardown(ctx));

  const create = (body: Record<string, unknown>, agent = c.membershipLead.agent) =>
    agent.post('/api/v1/follow-ups').send({ reason: 'general', dueDate: inDays(3), ...body });
  const progress = (id: string, body: Record<string, unknown>, agent = c.officer.agent) =>
    agent.post(`/api/v1/follow-ups/${id}/progress`).send(body);

  it('scenario 7: assigned to a membership officer, who records the outcome', async () => {
    const memberId = subject();
    const res = await create({
      memberId,
      reason: 'info_verification',
      details: 'Confirm his employer',
      assigneeMemberId: c.officer.member.id,
    }).expect(201);
    expect(res.body).toMatchObject({
      status: 'assigned',
      reason: 'info_verification',
      unit: { id: c.departments.Membership.id },
      assignee: { id: c.officer.member.id },
      member: { id: memberId },
      overdue: false,
      canReadOutcome: true,
    });
    const id = res.body.id;

    const mine = await c.officer.agent.get('/api/v1/follow-ups?view=mine').expect(200);
    expect(mine.body.data.map((f: { id: string }) => f.id)).toContain(id);

    await progress(id, { status: 'in_progress' }).expect(200);
    const noNote = await progress(id, { status: 'completed' }).expect(400);
    expect(noNote.body.error.code).toBe('VALIDATION_ERROR');
    const done = await progress(id, { status: 'completed', outcomeNote: NOTE }).expect(200);
    expect(done.body).toMatchObject({ status: 'completed', outcomeNote: NOTE });
    expect(done.body.completedAt).toBeTruthy();

    const lead = await c.membershipLead.agent.get(`/api/v1/follow-ups/${id}`).expect(200);
    expect(lead.body.outcomeNote).toBe(NOTE);

    const again = await progress(id, { status: 'rescheduled', dueDate: inDays(5) }).expect(409);
    expect(again.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('hides outcome notes from a membership officer who is not the assignee, and from readers', async () => {
    const f = await ctx.prisma.followUp.findFirstOrThrow({
      where: { tenantId: c.tenant.id, outcomeNote: NOTE },
    });
    // Not the assignee and no follow_ups.read: the follow-up does not exist for them.
    await officer2.agent.get(`/api/v1/follow-ups/${f.id}`).expect(404);
    await officer2.agent.get('/api/v1/follow-ups?view=all').expect(403);
    const theirs = await officer2.agent.get('/api/v1/follow-ups?view=mine').expect(200);
    expect(theirs.body.data).toHaveLength(0);
    await progress(f.id, { status: 'rescheduled', dueDate: inDays(2) }, officer2.agent).expect(404);

    // The President reads everything except the note.
    const p = await c.president.agent.get(`/api/v1/follow-ups/${f.id}`).expect(200);
    expect(p.body).toMatchObject({ status: 'completed', canReadOutcome: false });
    expect(p.body).not.toHaveProperty('outcomeNote');
    const all = await c.president.agent.get('/api/v1/follow-ups?view=all').expect(200);
    for (const row of all.body.data) expect(row).not.toHaveProperty('outcomeNote');
    expect(JSON.stringify(all.body)).not.toContain(NOTE);

    // Nor is the note copied into the audit log.
    const audit = await ctx.prisma.auditLog.findMany({ where: { entityId: f.id } });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain(NOTE);
  });

  it('reassignment moves the follow-up (and its note) away from the previous assignee', async () => {
    const f = (
      await create({ memberId: subject(), assigneeMemberId: c.officer.member.id }).expect(201)
    ).body;
    await progress(f.id, { status: 'unsuccessful', outcomeNote: 'No answer twice' }).expect(200);
    const moved = await c.membershipLead.agent
      .patch(`/api/v1/follow-ups/${f.id}`)
      .send({ assigneeMemberId: officer2.member.id })
      .expect(200);
    expect(moved.body.assignee.id).toBe(officer2.member.id);
    await c.officer.agent.get(`/api/v1/follow-ups/${f.id}`).expect(404);
    const now = await officer2.agent.get(`/api/v1/follow-ups/${f.id}`).expect(200);
    expect(now.body.outcomeNote).toBe('No answer twice');
    const r = await progress(
      f.id,
      { status: 'rescheduled', dueDate: inDays(4) },
      officer2.agent,
    ).expect(200);
    expect(r.body).toMatchObject({ status: 'rescheduled', dueDate: inDays(4), completedAt: null });
  });

  it('pending until assigned; assignees must hold a follow-up role in the unit subtree', async () => {
    const f = (await create({ memberId: subject() }).expect(201)).body;
    expect(f).toMatchObject({ status: 'pending', assignee: null });
    const early = await progress(f.id, { status: 'in_progress' }, c.membershipLead.agent).expect(
      409,
    );
    expect(early.body.error.code).toBe('INVALID_TRANSITION');

    for (const who of [
      c.financeOfficer.member.id,
      c.plainMember.member.id,
      other.officer.member.id,
    ]) {
      const bad = await c.membershipLead.agent
        .patch(`/api/v1/follow-ups/${f.id}`)
        .send({ assigneeMemberId: who })
        .expect(400);
      expect(bad.body.error.code).toBe('INVALID_ASSIGNEE');
    }
    const ok = await c.membershipLead.agent
      .patch(`/api/v1/follow-ups/${f.id}`)
      .send({ assigneeMemberId: c.officer.member.id })
      .expect(200);
    expect(ok.body.status).toBe('assigned');

    const people = await c.membershipLead.agent.get('/api/v1/follow-ups/assignees').expect(200);
    const ids = people.body.map((p: { memberId: string }) => p.memberId);
    expect(ids).toEqual(
      expect.arrayContaining([c.officer.member.id, officer2.member.id, c.membershipLead.member.id]),
    );
    expect(ids).not.toContain(c.financeOfficer.member.id);
  });

  it('one open follow-up per member and matter; dates cannot be in the past', async () => {
    const memberId = subject();
    const first = await create({ memberId, reason: 'absence' }).expect(201);
    const [a, b] = await Promise.all([
      create({ memberId, reason: 'absence' }),
      create({ memberId, reason: 'absence' }),
    ]);
    expect([a.status, b.status]).toEqual([409, 409]);
    expect(a.body.error).toMatchObject({
      code: 'FOLLOW_UP_EXISTS',
      details: { id: first.body.id },
    });
    await create({ memberId, reason: 'general' }).expect(201); // another matter is fine

    const past = await create({ memberId: subject(), dueDate: inDays(-2) }).expect(400);
    expect(past.body.error.code).toBe('DUE_DATE_PAST');
  });

  it('overdue is derived from the due date in the chapter timezone', async () => {
    const f = (
      await create({ memberId: subject(), assigneeMemberId: c.officer.member.id }).expect(201)
    ).body;
    await ctx.prisma.followUp.update({
      where: { id: f.id },
      data: { dueDate: new Date(`${inDays(-3)}T00:00:00Z`) },
    });
    const overdue = await c.officer.agent
      .get('/api/v1/follow-ups?view=mine&state=overdue')
      .expect(200);
    const row = overdue.body.data.find((r: { id: string }) => r.id === f.id);
    expect(row).toMatchObject({ overdue: true });
    await progress(f.id, { status: 'completed', outcomeNote: 'Done' }).expect(200);
    const after = await c.officer.agent
      .get('/api/v1/follow-ups?view=mine&state=overdue')
      .expect(200);
    expect(after.body.data.some((r: { id: string }) => r.id === f.id)).toBe(false);
  });

  it('suggests unpaid dues and tickets without an open follow-up, and links them', async () => {
    const memberId = subject();
    await ctx.prisma.member.update({ where: { id: memberId }, data: { status: 'active' } });
    const plan = await c.financeLead.agent
      .post('/api/v1/subscription-plans')
      .send({ name: 'Annual dues', amountMinor: 24000, period: 'annual' })
      .expect(201);
    await c.financeLead.agent
      .post(`/api/v1/subscription-plans/${plan.body.id}/generate`)
      .send({ periodStart: '2026-01-01' })
      .expect(200);
    const sub = await ctx.prisma.memberSubscription.findFirstOrThrow({
      where: { memberId, planId: plan.body.id },
    });
    const meeting = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'breakfast', meetingDate: inDays(10) })
      .expect(201);
    const event = await c.financeLead.agent
      .post('/api/v1/breakfast-meetings')
      .send({ meetingId: meeting.body.id, standardPriceMinor: 10000 })
      .expect(201);
    const ticket = await c.financeLead.agent
      .post(`/api/v1/breakfast-meetings/${event.body.id}/registrations`)
      .send({ memberId })
      .expect(201);

    const s = await c.membershipLead.agent.get('/api/v1/follow-ups/suggestions').expect(200);
    const forMember = s.body.filter((x: { member: { id: string } }) => x.member.id === memberId);
    expect(forMember).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ reason: 'subscription', relatedId: sub.id }),
        expect.objectContaining({
          reason: 'breakfast_ticket',
          relatedId: ticket.body.ticket.id,
          summary: expect.stringContaining('100.00 outstanding'),
        }),
      ]),
    );

    // Linking the wrong member's record is refused; the right one removes the suggestion.
    const wrong = await create({
      memberId: subject(),
      reason: 'subscription',
      relatedId: sub.id,
    }).expect(400);
    expect(wrong.body.error.code).toBe('INVALID_RELATED');
    await create({ memberId, reason: 'subscription', relatedId: sub.id }).expect(201);
    const s2 = await c.membershipLead.agent.get('/api/v1/follow-ups/suggestions').expect(200);
    expect(s2.body.some((x: { relatedId: string }) => x.relatedId === sub.id)).toBe(false);
    expect(s2.body.some((x: { relatedId: string }) => x.relatedId === ticket.body.ticket.id)).toBe(
      true,
    );
  });

  it('enforces permissions and unit scope', async () => {
    await create({ memberId: subjects[0] }, c.president.agent).expect(403);
    await create({ memberId: subjects[0] }, c.officer.agent).expect(403);
    await c.officer.agent.get('/api/v1/follow-ups/suggestions').expect(403);
    const finance = await create({
      memberId: subjects[0],
      unitId: c.departments.Finance.id,
    }).expect(403);
    expect(finance.body.error.code).toBe('FORBIDDEN');
    await c.plainMember.agent.get('/api/v1/follow-ups?view=all').expect(403);
    const plainMine = await c.plainMember.agent.get('/api/v1/follow-ups?view=mine').expect(200);
    expect(plainMine.body.data).toHaveLength(0);
  });

  it('isolates chapters', async () => {
    const f = await ctx.prisma.followUp.findFirstOrThrow({ where: { tenantId: c.tenant.id } });
    await other.membershipLead.agent.get(`/api/v1/follow-ups/${f.id}`).expect(404);
    await other.membershipLead.agent
      .patch(`/api/v1/follow-ups/${f.id}`)
      .send({ dueDate: inDays(9) })
      .expect(404);
    const res = await create({ memberId: subjects[0] }, other.membershipLead.agent).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('erasing a member clears follow-up details and notes', async () => {
    const memberId = subject();
    const f = (
      await create({
        memberId,
        details: 'Lives near the church',
        assigneeMemberId: c.officer.member.id,
      }).expect(201)
    ).body;
    await progress(f.id, { status: 'completed', outcomeNote: 'Has moved to Kumasi' }).expect(200);
    await c.membershipLead.agent.post(`/api/v1/members/${memberId}/erase`).expect(200);
    const row = await ctx.prisma.followUp.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ details: null, outcomeNote: null, status: 'completed' });
  });

  it('database CHECKs keep status, assignee and completion consistent', async () => {
    const f = await ctx.prisma.followUp.findFirstOrThrow({
      where: { tenantId: c.tenant.id, status: 'assigned' },
    });
    await expect(
      ctx.prisma.followUp.update({ where: { id: f.id }, data: { assigneeMemberId: null } }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.followUp.update({ where: { id: f.id }, data: { status: 'completed' } }),
    ).rejects.toThrow();
  });
});
