import { makeChapter, setup, teardown, TestContext } from './helpers';

describe('Tenant isolation and permissions', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  describe('tenant isolation', () => {
    it('lists only the caller’s own chapter members', async () => {
      const res = await a.membershipLead.agent.get('/api/v1/members?pageSize=100').expect(200);
      const ids = res.body.data.map((m: { id: string }) => m.id);
      expect(ids).toContain(a.plainMember.member.id);
      expect(ids).not.toContain(b.plainMember.member.id);
    });

    it('returns 404 (not 403) for another chapter’s member', async () => {
      await a.membershipLead.agent.get(`/api/v1/members/${b.plainMember.member.id}`).expect(404);
      await a.membershipLead.agent
        .patch(`/api/v1/members/${b.plainMember.member.id}`)
        .send({ profession: 'x' })
        .expect(404);
    });

    it('cannot record attendance across chapters', async () => {
      const meeting = await b.membershipLead.agent
        .post('/api/v1/meetings')
        .send({ type: 'monday', meetingDate: '2026-11-02' })
        .expect(201);
      await a.membershipLead.agent
        .post(`/api/v1/meetings/${meeting.body.id}/attendance`)
        .send({ memberId: a.plainMember.member.id })
        .expect(404);
    });

    it('cannot see another chapter’s unit tree', async () => {
      const res = await a.president.agent.get('/api/v1/units/tree').expect(200);
      expect(JSON.stringify(res.body)).not.toContain(b.root.id);
    });
  });

  describe('field-level privacy', () => {
    it('Finance sees basic member fields but not date of birth', async () => {
      const res = await a.financeOfficer.agent
        .get(`/api/v1/members/${a.plainMember.member.id}`)
        .expect(200);
      expect(res.body.phone).toBeDefined();
      expect(res.body.dob).toBeUndefined();
    });

    it('Membership Lead sees sensitive fields', async () => {
      const res = await a.membershipLead.agent
        .get(`/api/v1/members/${a.plainMember.member.id}`)
        .expect(200);
      expect(res.body.dob).toBe('1990-05-05');
    });

    it('a member sees their own profile, and nothing else', async () => {
      const me = await a.plainMember.agent.get('/api/v1/me/profile').expect(200);
      expect(me.body.id).toBe(a.plainMember.member.id);
      expect(me.body.dob).toBe('1990-05-05');
      await a.plainMember.agent.get('/api/v1/members').expect(403);
      await a.plainMember.agent.get(`/api/v1/members/${a.officer.member.id}`).expect(403);
    });
  });

  describe('role permissions', () => {
    it('only Membership can create members', async () => {
      const body = { firstName: 'New', lastName: 'Person', phone: '0277000111' };
      await a.officer.agent.post('/api/v1/members').send(body).expect(403);
      await a.financeLead.agent.post('/api/v1/members').send(body).expect(403);
      await a.president.agent.post('/api/v1/members').send(body).expect(403);
      const res = await a.membershipLead.agent.post('/api/v1/members').send(body).expect(201);
      expect(res.body.memberNumber).toMatch(/^TST-\d{4}$/);
      expect(res.body.phone).toBe('+233277000111');
    });

    it('rejects duplicate phone numbers', async () => {
      const res = await a.membershipLead.agent
        .post('/api/v1/members')
        .send({ firstName: 'Dup', lastName: 'Phone', phone: '+233 27 700 0111' })
        .expect(409);
      expect(res.body.error.code).toBe('DUPLICATE_PHONE');
    });

    it('records edit history visible to the Membership Lead', async () => {
      const id = a.plainMember.member.id;
      await a.membershipLead.agent
        .patch(`/api/v1/members/${id}`)
        .send({ profession: 'Architect' })
        .expect(200);
      const res = await a.membershipLead.agent.get(`/api/v1/members/${id}/history`).expect(200);
      expect(res.body[0]).toMatchObject({
        action: 'member.update',
        after: { profession: 'Architect' },
      });
    });

    it('Platform routes are closed to chapter roles', async () => {
      await a.president.agent.get('/api/v1/platform/tenants').expect(403);
    });
  });

  describe('units and roles', () => {
    it('a lead creates sub-units only inside their own subtree', async () => {
      const ok = await a.membershipLead.agent
        .post('/api/v1/units')
        .send({ parentId: a.departments.Membership.id, name: 'Welcome Team' })
        .expect(201);
      expect(ok.body.type).toBe('sub_unit');
      await a.membershipLead.agent
        .post('/api/v1/units')
        .send({ parentId: a.departments.Finance.id, name: 'Sneaky Team' })
        .expect(403);
    });

    it('a lead cannot hand out permissions they do not hold', async () => {
      await a.membershipLead.agent
        .post(`/api/v1/units/${a.departments.Membership.id}/assignments`)
        .send({ memberId: a.plainMember.member.id, roleKey: 'finance_officer' })
        .expect(403);
    });

    it('ending an assignment removes access on the next request', async () => {
      const assign = await a.membershipLead.agent
        .post(`/api/v1/units/${a.departments.Membership.id}/assignments`)
        .send({
          memberId: a.plainMember.member.id,
          roleKey: 'membership_officer',
          startDate: '2020-01-01',
        })
        .expect(201);
      await a.plainMember.agent.get('/api/v1/members').expect(200);

      const today = new Date().toISOString().slice(0, 10);
      await a.membershipLead.agent
        .patch(`/api/v1/assignments/${assign.body.id}`)
        .send({ endDate: today })
        .expect(200);
      await a.plainMember.agent.get('/api/v1/members').expect(403);

      const audit = await a.president.agent
        .get(`/api/v1/audit-logs?entityId=${assign.body.id}`)
        .expect(200);
      expect(audit.body.data.map((l: { action: string }) => l.action)).toEqual(
        expect.arrayContaining(['role.assign', 'role.end']),
      );
    });
  });
});
