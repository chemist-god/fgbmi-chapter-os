import { randomUUID } from 'crypto';
import { NOT_A_BANK_BALANCE } from '@chapter-os/shared';
import { loginAs, makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

describe('Finance ledger (M5: DL-044, DL-045, DL-046; Brief-2 scenarios 10, 11, 13)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let venue: string;
  let dues: string;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
  });
  afterAll(() => teardown(ctx));

  const record = (body: Record<string, unknown>, agent = c.financeOfficer.agent) =>
    agent.post('/api/v1/finance/transactions').send({
      entryDate: '2026-11-07',
      description: 'Breakfast venue hire',
      ...body,
    });

  it('Finance Lead manages categories; names are unique per direction', async () => {
    venue = (
      await c.financeLead.agent
        .post('/api/v1/finance/categories')
        .send({ name: 'Venue', direction: 'expense' })
        .expect(201)
    ).body.id;
    dues = (
      await c.financeLead.agent
        .post('/api/v1/finance/categories')
        .send({ name: 'Dues banked', direction: 'income' })
        .expect(201)
    ).body.id;
    const dup = await c.financeLead.agent
      .post('/api/v1/finance/categories')
      .send({ name: 'Venue', direction: 'expense' })
      .expect(409);
    expect(dup.body.error.code).toBe('DUPLICATE_CATEGORY');
    await c.financeLead.agent
      .post('/api/v1/finance/categories')
      .send({ name: 'Venue', direction: 'income' })
      .expect(201);
    await c.financeOfficer.agent
      .post('/api/v1/finance/categories')
      .send({ name: 'Sneaky', direction: 'income' })
      .expect(403);
    const patch = await c.financeLead.agent
      .patch(`/api/v1/finance/categories/${venue}`)
      .send({ direction: 'income' })
      .expect(400);
    expect(patch.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('scenario 10: a finance officer records an expense; a double tap records it once', async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([
      record({ categoryId: venue, amountMinor: 120000, idempotencyKey: key }),
      record({ categoryId: venue, amountMinor: 120000, idempotencyKey: key }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect([a.body.status, b.body.status].sort()).toEqual(['created', 'existing']);
    expect(a.body.entry).toMatchObject({
      direction: 'expense',
      amountMinor: 120000,
      currency: 'GHS',
      category: { id: venue, name: 'Venue' },
      verifiedAt: null,
    });
    expect(await ctx.prisma.financeEntry.count({ where: { idempotencyKey: key } })).toBe(1);

    const bad = await record({ categoryId: venue, amountMinor: -5 }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const foreign = (
      await ctx.prisma.financeCategory.create({
        data: { tenantId: other.tenant.id, name: 'Theirs', direction: 'income' },
      })
    ).id;
    const wrong = await record({ categoryId: foreign, amountMinor: 100 }).expect(400);
    expect(wrong.body.error.code).toBe('INVALID_CATEGORY');
  });

  it('scenario 11: people outside finance cannot see finance records', async () => {
    const sec = await makeMember(ctx.prisma, c.tenant.id, {
      login: true,
      role: 'secretary',
      unitId: c.root.id,
    });
    const secretary = await loginAs(ctx.app, sec.phone);
    for (const agent of [c.plainMember.agent, c.officer.agent, c.membershipLead.agent, secretary]) {
      await agent.get('/api/v1/finance/transactions').expect(403);
      await agent.get('/api/v1/finance/summary?from=2026-01-01&to=2026-12-31').expect(403);
      await agent.get('/api/v1/finance/categories').expect(403);
    }
    await c.president.agent.get('/api/v1/finance/transactions').expect(200);
    await c.president.agent
      .post('/api/v1/finance/transactions')
      .send({ categoryId: venue, amountMinor: 1, entryDate: '2026-11-07', description: 'x x x' })
      .expect(403);
    const theirs = await other.financeLead.agent.get('/api/v1/finance/transactions').expect(200);
    expect(theirs.body.data).toHaveLength(0);
  });

  it('verification: never one’s own entry; verified entries cannot be voided', async () => {
    const e = (await record({ categoryId: dues, amountMinor: 50000 }).expect(201)).body.entry;
    expect(e.direction).toBe('income');
    const own = (
      await record({ categoryId: venue, amountMinor: 900 }, c.financeLead.agent).expect(201)
    ).body.entry;
    const self = await c.financeLead.agent
      .post(`/api/v1/finance/transactions/${own.id}/verify`)
      .expect(403);
    expect(self.body.error.code).toBe('SELF_VERIFICATION');
    await c.financeOfficer.agent.post(`/api/v1/finance/transactions/${e.id}/verify`).expect(403);

    const v = await c.financeLead.agent
      .post(`/api/v1/finance/transactions/${e.id}/verify`)
      .expect(200);
    expect(v.body.verifiedBy).toContain('Test');
    const voided = await c.financeLead.agent
      .post(`/api/v1/finance/transactions/${e.id}/void`)
      .send({ reason: 'Mistake' })
      .expect(409);
    expect(voided.body.error.code).toBe('ENTRY_VERIFIED');

    // The database refuses self-verification and edits too.
    await expect(
      ctx.prisma.financeEntry.update({
        where: { id: own.id },
        data: { verifiedAt: new Date(), verifiedBy: own.recordedByUserId },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.financeEntry.update({ where: { id: e.id }, data: { amountMinor: 1 } }),
    ).rejects.toThrow();
    await expect(ctx.prisma.financeEntry.delete({ where: { id: e.id } })).rejects.toThrow();
  });

  it('a recorder voids their own unverified mistake; nobody else without correct rights', async () => {
    const e = (await record({ categoryId: venue, amountMinor: 777 }).expect(201)).body.entry;
    const someoneElse = (
      await record({ categoryId: venue, amountMinor: 778 }, c.financeLead.agent).expect(201)
    ).body.entry;
    await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${someoneElse.id}/void`)
      .send({ reason: 'Not mine' })
      .expect(403);
    const v = await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${e.id}/void`)
      .send({ reason: 'Typed twice' })
      .expect(200);
    expect(v.body).toMatchObject({ voidReason: 'Typed twice' });
    const list = await c.financeLead.agent.get('/api/v1/finance/transactions').expect(200);
    expect(list.body.data.some((r: { id: string }) => r.id === e.id)).toBe(false);
    const withVoided = await c.financeLead.agent
      .get('/api/v1/finance/transactions?voided=only')
      .expect(200);
    expect(withVoided.body.data.map((r: { id: string }) => r.id)).toContain(e.id);
  });

  it('scenario 13: correcting a verified entry voids it and links the replacement', async () => {
    const e = (
      await record({ categoryId: venue, amountMinor: 30000, description: 'Catering' }).expect(201)
    ).body.entry;
    await c.financeLead.agent.post(`/api/v1/finance/transactions/${e.id}/verify`).expect(200);
    await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${e.id}/correct`)
      .send({ reason: 'x', replacement: {} })
      .expect(403);
    const res = await c.financeLead.agent
      .post(`/api/v1/finance/transactions/${e.id}/correct`)
      .send({
        reason: 'Receipt says 300, not 3,000',
        replacement: {
          categoryId: venue,
          amountMinor: 3000,
          entryDate: '2026-11-07',
          description: 'Catering',
        },
      })
      .expect(201);
    expect(res.body.original).toMatchObject({
      id: e.id,
      voidReason: 'Corrected: Receipt says 300, not 3,000',
      correctedByEntryId: res.body.replacement.id,
    });
    expect(res.body.original.verifiedAt).toBeTruthy();
    expect(res.body.replacement).toMatchObject({
      amountMinor: 3000,
      correctsEntryId: e.id,
      verifiedAt: null,
    });
    const again = await c.financeLead.agent
      .post(`/api/v1/finance/transactions/${e.id}/correct`)
      .send({
        reason: 'Twice',
        replacement: {
          categoryId: venue,
          amountMinor: 1,
          entryDate: '2026-11-07',
          description: 'Twice',
        },
      })
      .expect(409);
    expect(again.body.error.code).toBe('ALREADY_VOIDED');
    const audit = await ctx.prisma.auditLog.findFirstOrThrow({
      where: { entityId: e.id, action: 'finance_entry.correct' },
    });
    expect(audit.before).toMatchObject({ amountMinor: 30000 });
  });

  it('receipts attach once, as image or PDF, and are readable with finance.read only', async () => {
    const e = (await record({ categoryId: venue, amountMinor: 4500 }).expect(201)).body.entry;
    const txt = await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${e.id}/attachment`)
      .attach('file', Buffer.from('hello'), 'receipt.png')
      .expect(400);
    expect(txt.body.error.code).toBe('UNSUPPORTED_FILE');
    const ok = await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${e.id}/attachment`)
      .attach('file', PNG, 'receipt.png')
      .expect(200);
    expect(ok.body.hasAttachment).toBe(true);
    await c.financeOfficer.agent
      .post(`/api/v1/finance/transactions/${e.id}/attachment`)
      .attach('file', Buffer.from('%PDF-1.4 test'), 'r.pdf')
      .expect(409);
    const file = await c.president.agent
      .get(`/api/v1/finance/transactions/${e.id}/attachment`)
      .expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    await c.membershipLead.agent.get(`/api/v1/finance/transactions/${e.id}/attachment`).expect(403);
    await other.financeLead.agent
      .get(`/api/v1/finance/transactions/${e.id}/attachment`)
      .expect(404);
  });

  it('summaries count live entries only, by month and category, and never claim a balance', async () => {
    // A dues payment in November, for reconciliation beside the ledger.
    const plan = await c.financeLead.agent
      .post('/api/v1/subscription-plans')
      .send({ name: 'Annual dues', amountMinor: 24000, period: 'annual' })
      .expect(201);
    await c.financeLead.agent
      .post(`/api/v1/subscription-plans/${plan.body.id}/generate`)
      .send({ periodStart: '2026-01-01' })
      .expect(200);
    const sub = await ctx.prisma.memberSubscription.findFirstOrThrow({
      where: { planId: plan.body.id },
    });
    await c.financeOfficer.agent
      .post(`/api/v1/subscriptions/${sub.id}/payments`)
      .send({ amountMinor: 24000, method: 'cash', paidAt: '2026-11-10T10:00:00Z' })
      .expect(201);

    const live = await ctx.prisma.financeEntry.findMany({
      where: { tenantId: c.tenant.id, voidedAt: null },
    });
    const income = live
      .filter((e) => e.direction === 'income')
      .reduce((s, e) => s + e.amountMinor, 0);
    const expense = live
      .filter((e) => e.direction === 'expense')
      .reduce((s, e) => s + e.amountMinor, 0);

    const m = await c.financeOfficer.agent
      .get('/api/v1/finance/summary?from=2026-10-01&to=2026-12-31&groupBy=month')
      .expect(200);
    expect(m.body.rows.map((r: { key: string }) => r.key)).toEqual([
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(m.body.rows[0]).toMatchObject({ incomeMinor: 0, expenseMinor: 0 });
    expect(m.body.rows[1]).toMatchObject({ incomeMinor: income, expenseMinor: expense });
    expect(m.body.totals).toEqual({
      incomeMinor: income,
      expenseMinor: expense,
      netMinor: income - expense,
    });
    expect(m.body.receipts).toEqual({ duesMinor: 24000, ticketsMinor: 0 });
    expect(m.body.note).toBe(NOT_A_BANK_BALANCE);
    expect(JSON.stringify(m.body).toLowerCase()).not.toMatch(/"balance/);

    const byCat = await c.financeLead.agent
      .get('/api/v1/finance/summary?from=2026-11-01&to=2026-11-30&groupBy=category')
      .expect(200);
    const venueRow = byCat.body.rows.find((r: { key: string }) => r.key === venue);
    expect(venueRow).toMatchObject({ label: 'Venue', direction: 'expense', expenseMinor: expense });

    const list = await c.financeLead.agent
      .get('/api/v1/finance/transactions?from=2026-11-01&to=2026-11-30')
      .expect(200);
    expect(list.body.totals).toEqual(m.body.totals);
    expect(list.body.note).toBe(NOT_A_BANK_BALANCE);
  });
});
