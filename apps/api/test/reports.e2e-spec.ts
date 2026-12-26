import ExcelJS from 'exceljs';
import { addDays, todayInZone } from '@chapter-os/shared';
import { makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

const binary = (res: import('supertest').Response, cb: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Reports (DL-023, Brief-2 Module 14)', () => {
  let ctx: TestContext;
  let a: Awaited<ReturnType<typeof makeChapter>>;
  let b: Awaited<ReturnType<typeof makeChapter>>;
  let planId: string;
  let subId: string;

  beforeAll(async () => {
    ctx = await setup();
    a = await makeChapter(ctx.prisma, ctx.app);
    b = await makeChapter(ctx.prisma, ctx.app);
    await ctx.prisma.member.update({
      where: { id: a.plainMember.member.id },
      data: { email: 'secret.person@example.com', dob: new Date('1990-02-03') },
    });
    await makeMember(ctx.prisma, b.tenant.id, { first: 'Otherchapter' });
    planId = (
      await a.financeLead.agent
        .post('/api/v1/subscription-plans')
        .send({ name: 'Annual dues', amountMinor: 24000, period: 'annual' })
        .expect(201)
    ).body.id;
    await a.financeLead.agent
      .post(`/api/v1/subscription-plans/${planId}/generate`)
      .send({ periodStart: '2026-01-01' })
      .expect(200);
    subId = (
      await ctx.prisma.memberSubscription.findFirstOrThrow({
        where: { memberId: a.plainMember.member.id, planId },
      })
    ).id;
    const p = await a.financeOfficer.agent
      .post(`/api/v1/subscriptions/${subId}/payments`)
      .send({
        amountMinor: 10000,
        method: 'mobile_money',
        reference: '=cmd|calc',
        paidAt: '2026-03-10T10:00:00Z',
      })
      .expect(201);
    await a.financeLead.agent
      .post(`/api/v1/subscription-payments/${p.body.payment.id}/verify`)
      .expect(200);
  });
  afterAll(() => teardown(ctx));

  it('lists only the reports each person may run', async () => {
    const keys = async (agent: typeof a.president.agent) =>
      (await agent.get('/api/v1/reports').expect(200)).body
        .map((r: { key: string }) => r.key)
        .sort();
    expect(await keys(a.plainMember.agent)).toEqual([]);
    expect(await keys(a.financeOfficer.agent)).toEqual([
      'breakfast-attendees',
      'breakfast-payments',
      'department-membership',
      'finance-expense',
      'finance-income',
      'membership-register',
      'outstanding-payments',
      'subscription-payments',
    ]);
    expect(await keys(a.president.agent)).toEqual([
      'attendance',
      'breakfast-attendees',
      'breakfast-payments',
      'department-membership',
      'finance-expense',
      'finance-income',
      'membership-register',
      'membership-status',
      'outstanding-payments',
      'subscription-payments',
      'tasks',
    ]);
    expect(await keys(a.membershipLead.agent)).toContain('tasks');
    expect(await keys(a.membershipLead.agent)).not.toContain('finance-income');
    const fo = (await a.financeOfficer.agent.get('/api/v1/reports').expect(200)).body;
    const register = fo.find((r: { key: string }) => r.key === 'membership-register');
    expect(register.columns.map((c: { key: string }) => c.key)).not.toContain('email');
  });

  it('refuses ordinary members, unknown reports, unknown filters and bad formats', async () => {
    await a.plainMember.agent.get('/api/v1/reports/membership-register').expect(403);
    await a.plainMember.agent.get('/api/v1/reports/subscription-payments?format=csv').expect(403);
    await a.financeOfficer.agent.get('/api/v1/reports/attendance').expect(403);
    await a.president.agent.get('/api/v1/reports/nope').expect(404);
    const bad = await a.president.agent
      .get('/api/v1/reports/membership-register?colour=red')
      .expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await a.president.agent.get('/api/v1/reports/membership-register?format=pdf').expect(400);
    await a.president.agent
      .get('/api/v1/reports/membership-register?from=2026-05-01&to=2026-01-01')
      .expect(400);
  });

  it('never gives a Finance Officer personal data, in any format', async () => {
    const json = await a.financeOfficer.agent
      .get('/api/v1/reports/membership-register')
      .expect(200);
    expect(json.body.columns.some((c: { pii?: boolean }) => c.pii)).toBe(false);
    expect(JSON.stringify(json.body)).not.toContain('secret.person@example.com');
    const csv = await a.financeOfficer.agent
      .get('/api/v1/reports/membership-register?format=csv')
      .expect(200);
    expect(csv.text).not.toContain('secret.person@example.com');
    expect(csv.text).not.toContain('1990-02-03');
    expect(csv.text.split('\r\n')[0]).not.toContain('Email');

    const lead = await a.membershipLead.agent
      .get('/api/v1/reports/membership-register?format=csv')
      .expect(200);
    expect(lead.text).toContain('secret.person@example.com');
    expect(lead.text).toContain('1990-02-03');
  });

  it('keeps each chapter to its own data', async () => {
    const res = await a.president.agent.get('/api/v1/reports/membership-register').expect(200);
    expect(JSON.stringify(res.body.rows)).not.toContain('Otherchapter');
    expect(res.body.total).toBe(6);
  });

  it('reports payments with names, money, verification and defused cells, and audits each run', async () => {
    const res = await a.financeLead.agent
      .get('/api/v1/reports/subscription-payments?from=2026-03-01&to=2026-03-31&verified=yes')
      .expect(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0]).toMatchObject({
      amount: 10000,
      method: 'mobile money',
      recordedBy: `${a.financeOfficer.member.firstName} ${a.financeOfficer.member.lastName}`,
      verifiedBy: `${a.financeLead.member.firstName} ${a.financeLead.member.lastName}`,
    });
    const none = await a.financeLead.agent
      .get('/api/v1/reports/subscription-payments?from=2026-04-01')
      .expect(200);
    expect(none.body.total).toBe(0);

    const csv = await a.financeLead.agent
      .get('/api/v1/reports/subscription-payments?format=csv')
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(
      /subscription-payments-\d{4}-\d{2}-\d{2}\.csv/,
    );
    expect(csv.text).toContain('"100.00"');
    expect(csv.text).toContain(`"'=cmd|calc"`);
    expect(csv.text).toContain('"2026-03-10 10:00"');

    const audits = await ctx.prisma.auditLog.findMany({
      where: { tenantId: a.tenant.id, action: 'report.run' },
    });
    expect(audits.length).toBeGreaterThanOrEqual(2);
    expect(audits.some((x) => (x.after as { format: string }).format === 'csv')).toBe(true);
  });

  it('works out what is still owed', async () => {
    const res = await a.financeLead.agent
      .get(`/api/v1/reports/outstanding-payments?planId=${planId}`)
      .expect(200);
    const row = res.body.rows.find(
      (r: { memberNumber: string }) => r.memberNumber === a.plainMember.member.memberNumber,
    );
    expect(row).toMatchObject({
      due: 24000,
      paid: 10000,
      verified: 10000,
      outstanding: 14000,
      status: 'Partially paid',
    });
  });

  it('breakfast reports: what each attendee owes, who was checked in, and every ticket payment', async () => {
    const meeting = await a.membershipLead.agent
      .post('/api/v1/meetings')
      .send({ type: 'breakfast', meetingDate: '2026-04-04' })
      .expect(201);
    const event = await a.financeLead.agent
      .post('/api/v1/breakfast-meetings')
      .send({ meetingId: meeting.body.id, standardPriceMinor: 15000 })
      .expect(201);
    const reg = (memberId: string) =>
      a.financeLead.agent
        .post(`/api/v1/breakfast-meetings/${event.body.id}/registrations`)
        .send({ memberId })
        .expect(201);
    const t1 = (await reg(a.plainMember.member.id)).body.ticket;
    await reg(a.officer.member.id);
    await a.financeOfficer.agent
      .post(`/api/v1/breakfast-registrations/${t1.id}/payments`)
      .send({ amountMinor: 5000, method: 'cash', paidAt: '2026-04-01T09:00:00Z' })
      .expect(201);
    await ctx.prisma.attendanceRecord.create({
      data: {
        tenantId: a.tenant.id,
        meetingId: meeting.body.id,
        memberId: a.plainMember.member.id,
        method: 'manual',
        checkedInAt: new Date('2026-04-04T07:30:00Z'),
        recordedBy: a.membershipLead.member.userId!,
      },
    });

    const att = await a.officer.agent
      .get('/api/v1/reports/breakfast-attendees?from=2026-04-01&to=2026-04-30')
      .expect(200);
    expect(att.body.total).toBe(2);
    const plain = att.body.rows.find(
      (r: { memberNumber: string }) => r.memberNumber === a.plainMember.member.memberNumber,
    );
    expect(plain).toMatchObject({
      meetingDate: '2026-04-04',
      ticketType: 'Standard',
      due: 15000,
      paid: 5000,
      outstanding: 10000,
      status: 'Partly paid',
      checkedIn: 'Yes',
    });
    const other = att.body.rows.find(
      (r: { memberNumber: string }) => r.memberNumber === a.officer.member.memberNumber,
    );
    expect(other).toMatchObject({ outstanding: 15000, status: 'Not paid', checkedIn: 'No' });

    const pay = await a.financeLead.agent
      .get('/api/v1/reports/breakfast-payments?from=2026-04-01&to=2026-04-01')
      .expect(200);
    expect(pay.body.rows).toEqual([
      expect.objectContaining({
        meetingDate: '2026-04-04',
        amount: 5000,
        method: 'cash',
        recordedBy: expect.stringContaining('Test'),
        verifiedAt: null,
      }),
    ]);
    // Dues reports are unaffected by ticket payments.
    const dues = await a.financeLead.agent
      .get('/api/v1/reports/subscription-payments?from=2026-04-01&to=2026-04-01')
      .expect(200);
    expect(dues.body.total).toBe(0);
    await b.financeLead.agent
      .get('/api/v1/reports/breakfast-payments')
      .expect(200)
      .expect((r) => expect(r.body.total).toBe(0));
  });

  it('tasks report: only the units the caller manages, with assignees and overdue flag', async () => {
    const today = todayInZone(a.tenant.timezone);
    const mk = (agent: typeof a.president.agent, unitId: string, title: string, extra = {}) =>
      agent
        .post('/api/v1/tasks')
        .send({ unitId, title, dueDate: addDays(today, 10), ...extra })
        .expect(201);
    await mk(a.membershipLead.agent, a.departments.Membership.id, 'Call new members', {
      assigneeMemberIds: [a.officer.member.id],
    });
    await mk(a.financeLead.agent, a.departments.Finance.id, 'Bank the breakfast money');
    await ctx.prisma.task.create({
      data: {
        tenantId: a.tenant.id,
        unitId: a.departments.Membership.id,
        title: 'Late task',
        dueDate: new Date(`${addDays(today, -3)}T00:00:00Z`),
        createdBy: a.membershipLead.member.userId!,
      },
    });

    const ml = await a.membershipLead.agent.get('/api/v1/reports/tasks').expect(200);
    expect(ml.body.rows.map((r: { title: string }) => r.title).sort()).toEqual([
      'Call new members',
      'Late task',
    ]);
    expect(
      ml.body.rows.find((r: { title: string }) => r.title === 'Call new members'),
    ).toMatchObject({
      unit: 'Membership',
      status: expect.any(String),
      overdue: 'No',
      assignees: expect.stringContaining('Test'),
      dueDate: addDays(today, 10),
    });
    const late = await a.membershipLead.agent.get('/api/v1/reports/tasks?overdue=yes').expect(200);
    expect(late.body.rows).toEqual([
      expect.objectContaining({ title: 'Late task', overdue: 'Yes' }),
    ]);
    // A sibling department's unit gives an empty report, never its tasks.
    const sibling = await a.membershipLead.agent
      .get(`/api/v1/reports/tasks?unitId=${a.departments.Finance.id}`)
      .expect(200);
    expect(sibling.body.total).toBe(0);
    const all = await a.president.agent.get('/api/v1/reports/tasks').expect(200);
    expect(all.body.total).toBe(3);
    await a.financeOfficer.agent.get('/api/v1/reports/tasks').expect(403);
    await b.president.agent
      .get('/api/v1/reports/tasks')
      .expect(200)
      .expect((r) => expect(r.body.total).toBe(0));
  });

  it('finance reports: income and expense apart, verification and corrections shown', async () => {
    const cat = async (name: string, direction: string) =>
      (
        await a.financeLead.agent
          .post('/api/v1/finance/categories')
          .send({ name, direction })
          .expect(201)
      ).body.id;
    const venue = await cat('Venue hire', 'expense');
    const donations = await cat('Donations', 'income');
    const rec = async (categoryId: string, amountMinor: number, entryDate: string) =>
      (
        await a.financeOfficer.agent
          .post('/api/v1/finance/transactions')
          .send({ categoryId, amountMinor, entryDate, description: 'Entry', reference: 'R-1' })
          .expect(201)
      ).body.entry;
    const gift = await rec(donations, 50000, '2026-06-01');
    const hire = await rec(venue, 30000, '2026-06-02');
    await a.financeLead.agent.post(`/api/v1/finance/transactions/${gift.id}/verify`).expect(200);
    await a.financeLead.agent
      .post(`/api/v1/finance/transactions/${hire.id}/correct`)
      .send({
        reason: 'Wrong amount',
        replacement: {
          categoryId: venue,
          amountMinor: 32000,
          entryDate: '2026-06-03',
          description: 'Entry',
        },
      })
      .expect(201);

    const income = await a.financeOfficer.agent
      .get('/api/v1/reports/finance-income?from=2026-06-01&to=2026-06-30')
      .expect(200);
    expect(income.body.rows).toEqual([
      expect.objectContaining({
        entryDate: '2026-06-01',
        category: 'Donations',
        amount: 50000,
        reference: 'R-1',
        receipt: 'No',
        verifiedAt: expect.any(String),
        verifiedBy: expect.stringContaining('Test'),
        voidedAt: null,
      }),
    ]);
    const expense = await a.president.agent
      .get('/api/v1/reports/finance-expense?from=2026-06-01&to=2026-06-30')
      .expect(200);
    expect(expense.body.total).toBe(2);
    const replacement = expense.body.rows.find((r: { amount: number }) => r.amount === 32000);
    expect(replacement).toMatchObject({ correctionOf: '2026-06-02', verifiedAt: null });
    const original = expense.body.rows.find((r: { amount: number }) => r.amount === 30000);
    expect(original.voidedAt).not.toBeNull();
    expect(original.voidReason).toContain('Wrong amount');
    const live = await a.president.agent
      .get('/api/v1/reports/finance-expense?from=2026-06-01&to=2026-06-30&voided=no')
      .expect(200);
    expect(live.body.rows.map((r: { amount: number }) => r.amount)).toEqual([32000]);
    const byCategory = await a.president.agent
      .get(`/api/v1/reports/finance-income?categoryId=${donations}&verified=no`)
      .expect(200);
    expect(byCategory.body.total).toBe(0);

    await a.membershipLead.agent.get('/api/v1/reports/finance-income').expect(403);
    await b.financeLead.agent
      .get('/api/v1/reports/finance-expense')
      .expect(200)
      .expect((r) => expect(r.body.total).toBe(0));
  });

  it('exports a 500-member register as XLSX in under 5 seconds', async () => {
    const big = await makeChapter(ctx.prisma, ctx.app);
    await ctx.prisma.member.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        tenantId: big.tenant.id,
        memberNumber: `BIG-${String(i).padStart(4, '0')}`,
        firstName: `Member${i}`,
        lastName: 'Bulk',
        phone: `+2332000${String(i).padStart(5, '0')}`,
        joinDate: new Date('2024-01-01'),
      })),
    });
    const started = Date.now();
    const res = await big.membershipLead.agent
      .get('/api/v1/reports/membership-register?format=xlsx')
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(Date.now() - started).toBeLessThan(5000);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as never);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(1 + 506);
    expect(ws.getRow(1).getCell(1).value).toBe('Member number');
    const joinCol = (ws.getRow(1).values as string[]).indexOf('Join date');
    expect(ws.getRow(2).getCell(joinCol).value).toBeInstanceOf(Date);
  });
});
