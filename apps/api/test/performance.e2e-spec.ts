import { randomUUID } from 'crypto';
import { addDays, todayInZone } from '@chapter-os/shared';
import { makeChapter, setup, teardown, TestContext } from './helpers';

/**
 * Performance pass (ROADMAP M6 item 3): a chapter of 500 members with two years of weekly
 * meetings, dues and breakfasts. The target is under 2 s on a slow mobile connection; the server
 * share is held to 1 s per call and the JSON kept small enough to cross a 3G link in the rest.
 */
const SERVER_BUDGET_MS = 1000;
/** About one second of a throttled 3G link (≈ 400 kbit/s down). */
const PAYLOAD_BUDGET_BYTES = 50_000;

describe('Performance with 500 members and two years of meetings (M6)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    const p = ctx.prisma;
    const tenantId = c.tenant.id;
    const today = todayInZone(c.tenant.timezone);
    const d = (s: string) => new Date(`${s}T00:00:00Z`);
    const recorder = c.financeOfficer.member.userId!;

    const memberIds = Array.from({ length: 500 }, () => randomUUID());
    await p.member.createMany({
      data: memberIds.map((id, i) => ({
        id,
        tenantId,
        memberNumber: `PERF-${String(i).padStart(4, '0')}`,
        firstName: `Member${i}`,
        lastName: 'Load',
        phone: `+2332100${String(i).padStart(5, '0')}`,
        joinDate: d(addDays(today, -800)),
      })),
    });

    // 104 weekly meetings; each member attends about two in three.
    const meetings = Array.from({ length: 104 }, (_, w) => ({
      id: randomUUID(),
      tenantId,
      type: 'monday' as const,
      meetingDate: d(addDays(today, -7 * (w + 1))),
      status: 'held' as const,
    }));
    await p.meeting.createMany({ data: meetings });
    const attendance = meetings.flatMap((m, w) =>
      memberIds
        .filter((_, i) => (i + w) % 3 !== 0)
        .map((memberId) => ({
          tenantId,
          meetingId: m.id,
          memberId,
          checkedInAt: m.meetingDate,
          recordedBy: recorder,
        })),
    );
    for (let i = 0; i < attendance.length; i += 5000)
      await p.attendanceRecord.createMany({ data: attendance.slice(i, i + 5000) });

    // 24 monthly dues per member; three in four paid with a payment row.
    const plan = await p.subscriptionPlan.create({
      data: { tenantId, name: 'Monthly', amountMinor: 5000, period: 'monthly' },
    });
    const [y, mo] = today.split('-').map(Number);
    const months = Array.from({ length: 24 }, (_, k) =>
      new Date(Date.UTC(y, mo - 1 - k, 1)).toISOString().slice(0, 10),
    );
    const subs = memberIds.flatMap((memberId, i) =>
      months.map((m, k) => {
        const paid = (i + k) % 4 !== 0;
        return {
          id: randomUUID(),
          tenantId,
          memberId,
          planId: plan.id,
          periodStart: d(m),
          periodEnd: d(m),
          amountDueMinor: 5000,
          amountPaidMinor: paid ? 5000 : 0,
          status: paid ? ('paid' as const) : ('unpaid' as const),
        };
      }),
    );
    for (let i = 0; i < subs.length; i += 5000)
      await p.memberSubscription.createMany({ data: subs.slice(i, i + 5000) });
    const payments = subs
      .filter((s) => s.status === 'paid')
      .map((s) => ({
        tenantId,
        memberSubscriptionId: s.id,
        amountMinor: 5000,
        method: 'cash' as const,
        paidAt: s.periodStart,
        recordedBy: recorder,
      }));
    for (let i = 0; i < payments.length; i += 5000)
      await p.subscriptionPayment.createMany({ data: payments.slice(i, i + 5000) });

    // A ledger of about 600 entries.
    const income = await p.financeCategory.create({
      data: { tenantId, name: 'Income', direction: 'income' },
    });
    await p.financeEntry.createMany({
      data: Array.from({ length: 600 }, (_, i) => ({
        tenantId,
        direction: 'income' as const,
        categoryId: income.id,
        amountMinor: 1000 + i,
        currency: 'GHS',
        entryDate: d(addDays(today, -i)),
        description: 'Load',
        recordedBy: recorder,
      })),
    });
    // Fresh statistics, as a live database would have after autovacuum.
    await p.$executeRawUnsafe('ANALYZE');
  }, 300_000);
  afterAll(() => teardown(ctx));

  it.each([
    ['executive', 'president'],
    ['membership', 'membershipLead'],
    ['finance', 'financeLead'],
    ['me', 'plainMember'],
  ] as const)('the %s dashboard answers within budget', async (name, who) => {
    const agent = c[who].agent;
    await agent.get(`/api/v1/dashboards/${name}`).expect(200); // warm-up
    const started = performance.now();
    const res = await agent.get(`/api/v1/dashboards/${name}`).expect(200);
    const ms = performance.now() - started;
    const bytes = Buffer.byteLength(JSON.stringify(res.body));
    process.stdout.write(`dashboard ${name}: ${ms.toFixed(0)} ms, ${bytes} bytes\n`);
    expect(ms).toBeLessThan(SERVER_BUDGET_MS);
    expect(bytes).toBeLessThan(PAYLOAD_BUDGET_BYTES);
  });

  it('member search and the dues list answer within budget', async () => {
    for (const path of [
      '/api/v1/members?search=Member42&pageSize=25',
      '/api/v1/subscriptions?status=unpaid&pageSize=25',
      '/api/v1/analytics/attendance/absentees',
    ]) {
      await c.president.agent.get(path).expect(200);
      const started = performance.now();
      await c.president.agent.get(path).expect(200);
      const ms = performance.now() - started;
      process.stdout.write(`${path}: ${ms.toFixed(0)} ms\n`);
      expect(ms).toBeLessThan(path.includes('search') ? 300 : SERVER_BUDGET_MS);
    }
  });
});
