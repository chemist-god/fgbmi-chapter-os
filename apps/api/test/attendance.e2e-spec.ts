import { randomUUID } from 'crypto';
import { makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

describe('Meetings and attendance', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let meetingId: string;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    const m = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'monday', meetingDate: '2026-11-23', theme: 'Faith at Work' })
      .expect(201);
    meetingId = m.body.id;
  });
  afterAll(() => teardown(ctx));

  it('generates Mondays and last-Saturday breakfasts idempotently', async () => {
    const first = await c.membershipLead.agent
      .post('/api/v1/meetings/generate-schedule')
      .send({ from: '2027-01-01', to: '2027-02-28' })
      .expect(200);
    expect(first.body).toMatchObject({ mondays: 8, breakfasts: 2, created: 10 });
    const again = await c.membershipLead.agent
      .post('/api/v1/meetings/generate-schedule')
      .send({ from: '2027-01-01', to: '2027-02-28' })
      .expect(200);
    expect(again.body).toMatchObject({ created: 0, skipped: 10 });
    const list = await c.officer.agent
      .get('/api/v1/meetings?type=breakfast&from=2027-01-01&to=2027-02-28')
      .expect(200);
    expect(list.body.data.map((m: { meetingDate: string }) => m.meetingDate).sort()).toEqual([
      '2027-01-30',
      '2027-02-27',
    ]);
  });

  it('refuses a duplicate meeting on the same date and type', async () => {
    const res = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'monday', meetingDate: '2026-11-23' })
      .expect(409);
    expect(res.body.error.code).toBe('MEETING_EXISTS');
  });

  it('check-in is idempotent: second tap returns the existing record', async () => {
    const url = `/api/v1/meetings/${meetingId}/attendance`;
    const body = { memberId: c.plainMember.member.id };
    const first = await c.officer.agent.post(url).send(body).expect(201);
    expect(first.body.status).toBe('created');
    const second = await c.officer.agent.post(url).send(body).expect(200);
    expect(second.body).toMatchObject({ status: 'existing', record: { id: first.body.record.id } });
    const list = await c.officer.agent.get(url).expect(200);
    expect(list.body).toHaveLength(1);
  });

  it('replaying the same idempotency key never duplicates', async () => {
    const { member } = await makeMember(ctx.prisma, c.tenant.id);
    const key = randomUUID();
    const url = `/api/v1/meetings/${meetingId}/attendance`;
    await c.officer.agent.post(url).send({ memberId: member.id, idempotencyKey: key }).expect(201);
    const replay = await c.officer.agent
      .post(url)
      .send({ memberId: member.id, idempotencyKey: key })
      .expect(200);
    expect(replay.body.status).toBe('existing');
  });

  it('a mistaken check-in can be removed by the lead (audited) and later restored', async () => {
    const { member } = await makeMember(ctx.prisma, c.tenant.id);
    const url = `/api/v1/meetings/${meetingId}/attendance`;
    const created = await c.officer.agent.post(url).send({ memberId: member.id }).expect(201);
    await c.officer.agent.delete(`/api/v1/attendance/${created.body.record.id}`).expect(403);
    await c.membershipLead.agent.delete(`/api/v1/attendance/${created.body.record.id}`).expect(200);
    const restored = await c.officer.agent.post(url).send({ memberId: member.id }).expect(201);
    expect(restored.body).toMatchObject({
      status: 'restored',
      record: { id: created.body.record.id },
    });
  });

  it('batch sync reports per-item results', async () => {
    const { member } = await makeMember(ctx.prisma, c.tenant.id);
    const res = await c.officer.agent
      .post('/api/v1/attendance/batch')
      .send({
        items: [
          {
            meetingId,
            memberId: member.id,
            idempotencyKey: randomUUID(),
            checkedInAt: '2026-11-23T18:05:00Z',
          },
          { meetingId, memberId: member.id, idempotencyKey: randomUUID() },
          { meetingId, memberId: randomUUID(), idempotencyKey: randomUUID() },
        ],
      })
      .expect(201);
    expect(res.body.results.map((r: { ok: boolean; status?: string }) => [r.ok, r.status])).toEqual(
      [
        [true, 'created'],
        [true, 'existing'],
        [false, undefined],
      ],
    );
  });

  it('checks in by scanning an issued membership card', async () => {
    const { member } = await makeMember(ctx.prisma, c.tenant.id);
    const card = await c.membershipLead.agent
      .post(`/api/v1/members/${member.id}/cards`)
      .expect(201);
    // A pending card cannot be used yet.
    await c.officer.agent
      .post(`/api/v1/meetings/${meetingId}/attendance/scan`)
      .send({ qrToken: card.body.qrToken })
      .expect(404);
    await c.membershipLead.agent
      .patch(`/api/v1/cards/${card.body.id}`)
      .send({ action: 'issue' })
      .expect(200);
    const scan = await c.officer.agent
      .post(`/api/v1/meetings/${meetingId}/attendance/scan`)
      .send({ qrToken: card.body.qrToken })
      .expect(201);
    expect(scan.body.record).toMatchObject({ method: 'qr', member: { id: member.id } });
    // Marking it lost rotates the token, so the printed QR stops working.
    await c.membershipLead.agent
      .patch(`/api/v1/cards/${card.body.id}`)
      .send({ action: 'mark_lost' })
      .expect(200);
    await c.officer.agent.get(`/api/v1/cards/lookup?token=${card.body.qrToken}`).expect(404);
  });

  it('returns chart-ready trend data and the member heatmap', async () => {
    const trend = await c.president.agent
      .get('/api/v1/analytics/attendance/trend?from=2026-11-01&to=2026-11-30')
      .expect(200);
    const point = trend.body.find((p: { meetingId: string }) => p.meetingId === meetingId);
    expect(point).toMatchObject({ date: '2026-11-23', type: 'monday', visitors: 0 });
    expect(point.members).toBeGreaterThanOrEqual(4);
    await c.officer.agent.get('/api/v1/analytics/attendance/trend').expect(403);

    const heat = await c.plainMember.agent
      .get('/api/v1/me/attendance/heatmap?year=2026')
      .expect(200);
    expect(heat.body.find((d: { meetingId: string }) => d.meetingId === meetingId)).toMatchObject({
      attended: true,
    });
  });

  it('lists absentees who missed the last N Mondays', async () => {
    const res = await c.membershipLead.agent
      .get('/api/v1/analytics/attendance/absentees?consecutive=1')
      .expect(200);
    const ids = res.body.members.map((m: { id: string }) => m.id);
    expect(ids).toContain(c.financeLead.member.id);
    expect(ids).not.toContain(c.plainMember.member.id);
  });
  it("leaves today's in-progress meeting out of trend and absentee analytics", async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Accra' }).format(new Date());
    const live = await c.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'monday', meetingDate: today })
      .expect((r) => expect([201, 409]).toContain(r.status));
    const liveId = live.body.id ?? live.body.error?.details?.meetingId;
    const trend = await c.president.agent.get('/api/v1/analytics/attendance/trend').expect(200);
    expect(trend.body.map((p: { meetingId: string }) => p.meetingId)).not.toContain(liveId);
    const abs = await c.membershipLead.agent
      .get('/api/v1/analytics/attendance/absentees?consecutive=1')
      .expect(200);
    expect(abs.body.meetings).not.toContain(today);
  });
});
