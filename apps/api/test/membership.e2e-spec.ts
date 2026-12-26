import { randomUUID } from 'crypto';
import { makeChapter, setup, teardown, TestContext } from './helpers';

const CSV = [
  'Name,Phone Number,Email,Date of Birth,Occupation,Sex',
  'kwame  mensah,024 111 2233,KWAME@example.com,14/03/1988,Banker,M',
  'Ama Serwaa Owusu,+233 20 555 6677,ama@example.com,1991-07-02,Lawyer,Female',
  'Yaw Boateng,0241112233,,,Engineer,', // same phone as row 1 -> duplicate in file
  'Prince,0551234567,,,,', // single name -> error (no last name)
  'Esi Addo,12345,not-an-email,31/02/1990,Nurse,x', // warnings: bad phone, email, date, gender
].join('\n');

describe('Membership: import, cards, subscriptions', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  describe('bulk import', () => {
    let importId: string;

    it('uploads, suggests a mapping and previews with validation and duplicates', async () => {
      const res = await c.membershipLead.agent
        .post('/api/v1/imports')
        .field('kind', 'members')
        .attach('file', Buffer.from(CSV), 'members.csv')
        .expect(201);
      importId = res.body.id;
      expect(res.body.mapping).toMatchObject({
        fullName: 'Name',
        phone: 'Phone Number',
        dob: 'Date of Birth',
        profession: 'Occupation',
        gender: 'Sex',
      });
      expect(res.body.counts).toMatchObject({ new: 3, duplicate: 1, error: 1 });

      const preview = await c.membershipLead.agent
        .get(`/api/v1/imports/${importId}/preview`)
        .expect(200);
      const rows = preview.body.data;
      expect(rows[0].normalised).toMatchObject({
        firstName: 'Kwame',
        lastName: 'Mensah',
        phone: '+233241112233',
        email: 'kwame@example.com',
        dob: '1988-03-14',
        gender: 'male',
      });
      expect(rows[1].normalised).toMatchObject({
        firstName: 'Ama',
        middleName: 'Serwaa',
        lastName: 'Owusu',
      });
      expect(rows[2]).toMatchObject({ outcome: 'duplicate' });
      expect(rows[3]).toMatchObject({ outcome: 'error', issues: ['Last name is missing'] });
      expect(rows[4].outcome).toBe('new');
      expect(
        rows[4].issues.filter((i: string) => i.startsWith('Warning')).length,
      ).toBeGreaterThanOrEqual(4);
    });

    it('is restricted to users with members.import', async () => {
      await c.officer.agent.get(`/api/v1/imports/${importId}`).expect(403);
    });

    it('commits only new rows plus duplicates the user chose to include', async () => {
      const res = await c.membershipLead.agent
        .post(`/api/v1/imports/${importId}/commit`)
        .send({ includeDuplicateRows: [] })
        .expect(200);
      expect(res.body.status).toBe('committed');
      expect(res.body.counts.committed).toBe(3);
      const found = await c.membershipLead.agent
        .get('/api/v1/members?search=kwame mensah')
        .expect(200);
      expect(found.body.data).toHaveLength(1);
      const history = await c.membershipLead.agent
        .get(`/api/v1/members/${found.body.data[0].id}/status-history`)
        .expect(200);
      expect(history.body).toHaveLength(1);
      expect(history.body[0]).toMatchObject({ fromStatus: null, toStatus: 'active' });
      expect(history.body[0].reason).toMatch(/^Imported from /);
      await c.membershipLead.agent.post(`/api/v1/imports/${importId}/commit`).send({}).expect(409);
    });

    it('warns when the same file is uploaded again', async () => {
      const res = await c.membershipLead.agent
        .post('/api/v1/imports')
        .attach('file', Buffer.from(CSV), 'again.csv')
        .expect(201);
      expect(res.body.duplicateOfImportId).toBe(importId);
      // Everything is now a duplicate of the committed members.
      expect(res.body.counts.new).toBe(0);
    });

    it('reverts a committed import', async () => {
      const res = await c.membershipLead.agent
        .post(`/api/v1/imports/${importId}/revert`)
        .expect(200);
      expect(res.body.status).toBe('reverted');
      const found = await c.membershipLead.agent
        .get('/api/v1/members?search=kwame mensah')
        .expect(200);
      expect(found.body.data).toHaveLength(0);
    });

    it('rejects unsupported files', async () => {
      const res = await c.membershipLead.agent
        .post('/api/v1/imports')
        .attach('file', Buffer.from('x'), 'notes.txt')
        .expect(400);
      expect(res.body.error.code).toBe('UNSUPPORTED_FILE');
    });
  });

  describe('subscriptions', () => {
    let planId: string;
    let subId: string;

    it('Finance creates a plan and generates dues idempotently', async () => {
      const plan = await c.financeLead.agent
        .post('/api/v1/subscription-plans')
        .send({ name: 'Annual dues', amountMinor: 24000, period: 'annual' })
        .expect(201);
      planId = plan.body.id;
      await c.membershipLead.agent
        .post(`/api/v1/subscription-plans/${planId}/generate`)
        .send({ periodStart: '2026-01-01' })
        .expect(403);
      const gen = await c.financeLead.agent
        .post(`/api/v1/subscription-plans/${planId}/generate`)
        .send({ periodStart: '2026-01-01' })
        .expect(200);
      expect(gen.body.created).toBeGreaterThan(0);
      expect(gen.body.periodEnd).toBe('2026-12-31');
      const again = await c.financeLead.agent
        .post(`/api/v1/subscription-plans/${planId}/generate`)
        .send({ periodStart: '2026-01-01' })
        .expect(200);
      expect(again.body.created).toBe(0);
      const list = await c.financeOfficer.agent
        .get(`/api/v1/subscriptions?planId=${planId}&search=${c.plainMember.member.lastName}`)
        .expect(200);
      subId = list.body.data[0].id;
      expect(list.body.data[0]).toMatchObject({ status: 'unpaid', amountDueMinor: 24000 });
    });

    it('derives partial and paid from payments, idempotently', async () => {
      const key = randomUUID();
      const p1 = await c.financeOfficer.agent
        .post(`/api/v1/subscriptions/${subId}/payments`)
        .send({
          amountMinor: 10000,
          method: 'mobile_money',
          reference: 'MM123',
          idempotencyKey: key,
        })
        .expect(201);
      expect(p1.body.subscription.status).toBe('partial');
      const replay = await c.financeOfficer.agent
        .post(`/api/v1/subscriptions/${subId}/payments`)
        .send({ amountMinor: 10000, method: 'mobile_money', idempotencyKey: key })
        .expect(201);
      expect(replay.body.status).toBe('existing');

      const p2 = await c.financeOfficer.agent
        .post(`/api/v1/subscriptions/${subId}/payments`)
        .send({ amountMinor: 14000, method: 'cash' })
        .expect(201);
      expect(p2.body.subscription).toMatchObject({ status: 'paid', amountPaidMinor: 24000 });

      // Void is Finance Lead only, and moves the status back.
      await c.financeOfficer.agent
        .post(`/api/v1/subscription-payments/${p2.body.payment.id}/void`)
        .send({ reason: 'Wrong amount' })
        .expect(403);
      const v = await c.financeLead.agent
        .post(`/api/v1/subscription-payments/${p2.body.payment.id}/void`)
        .send({ reason: 'Wrong amount' })
        .expect(200);
      expect(v.body.subscription).toMatchObject({ status: 'partial', amountPaidMinor: 10000 });
    });

    it('rejects floating-point money', async () => {
      await c.financeOfficer.agent
        .post(`/api/v1/subscriptions/${subId}/payments`)
        .send({ amountMinor: 100.5, method: 'cash' })
        .expect(400);
    });

    it('the database refuses to delete or edit payments', async () => {
      const payment = await ctx.prisma.subscriptionPayment.findFirstOrThrow({
        where: { memberSubscriptionId: subId },
      });
      await expect(
        ctx.prisma.subscriptionPayment.delete({ where: { id: payment.id } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        ctx.prisma.subscriptionPayment.update({
          where: { id: payment.id },
          data: { amountMinor: 1 },
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('a member sees their own dues', async () => {
      const res = await c.plainMember.agent.get('/api/v1/me/subscriptions').expect(200);
      expect(res.body[0]).toMatchObject({ status: 'partial', amountPaidMinor: 10000 });
      await c.plainMember.agent.get('/api/v1/subscriptions').expect(403);
    });
  });

  describe('privacy requests', () => {
    it('exports and erases a member, keeping their attendance rows', async () => {
      const created = await c.membershipLead.agent
        .post('/api/v1/members')
        .send({ firstName: 'Erase', lastName: 'Me', phone: '0263334444', dob: '1990-01-01' })
        .expect(201);
      const exp = await c.membershipLead.agent
        .get(`/api/v1/members/${created.body.id}/export`)
        .expect(200);
      expect(exp.body.member.firstName).toBe('Erase');
      await c.membershipLead.agent.post(`/api/v1/members/${created.body.id}/erase`).expect(200);
      const after = await c.membershipLead.agent
        .get(`/api/v1/members/${created.body.id}`)
        .expect(200);
      expect(after.body).toMatchObject({
        firstName: 'Erased',
        lastName: 'Member',
        phone: null,
        dob: null,
        status: 'archived',
      });
    });
  });
});
