import { addDays, NOT_A_BANK_BALANCE, todayInZone } from '@chapter-os/shared';
import { loginAs, makeChapter, makeMember, setup, teardown, TestContext } from './helpers';

/**
 * Every dashboard figure is checked against records created here (ROADMAP M5: "each number
 * tested against known data"). Dates are relative to the chapter's today, so the suite holds on
 * any day of the year.
 */
describe('Dashboards (M5: Brief-2 Module 12; RBAC §3)', () => {
  let ctx: TestContext;
  let c: Awaited<ReturnType<typeof makeChapter>>;
  let other: Awaited<ReturnType<typeof makeChapter>>;
  let today: string;
  let breakfastMeetingId: string;

  const d = (s: string) => new Date(`${s}T00:00:00Z`);

  beforeAll(async () => {
    ctx = await setup();
    c = await makeChapter(ctx.prisma, ctx.app);
    other = await makeChapter(ctx.prisma, ctx.app);
    const p = ctx.prisma;
    const tenantId = c.tenant.id;
    today = todayInZone(c.tenant.timezone);
    const now = new Date();
    const fo = c.financeOfficer.member.userId!;
    const fl = c.financeLead.member.userId!;

    // ---- members: 6 active from makeChapter, plus these ----
    await makeMember(p, tenantId).then(({ member }) =>
      p.member.update({
        where: { id: member.id },
        data: { status: 'pending', joinDate: d(today) },
      }),
    );
    await makeMember(p, tenantId).then(({ member }) =>
      p.member.update({ where: { id: member.id }, data: { status: 'inactive' } }),
    );
    await makeMember(p, tenantId).then(({ member }) =>
      p.member.update({ where: { id: member.id }, data: { deletedAt: now } }),
    );

    // ---- dues ----
    const plan = await p.subscriptionPlan.create({
      data: { tenantId, name: 'Monthly', amountMinor: 5000, period: 'monthly' },
    });
    const thisPeriod = d(`${today.slice(0, 7)}-01`);
    const sub = (memberId: string, data: Record<string, unknown>, periodStart = thisPeriod) =>
      p.memberSubscription.create({
        data: {
          tenantId,
          memberId,
          planId: plan.id,
          periodStart,
          periodEnd: periodStart,
          amountDueMinor: 5000,
          ...data,
        },
      });
    await sub(c.plainMember.member.id, {});
    const partial = await sub(c.financeOfficer.member.id, {
      amountPaidMinor: 2000,
      status: 'partial',
    });
    const paid = await sub(c.financeLead.member.id, { amountPaidMinor: 5000, status: 'paid' });
    await sub(c.officer.member.id, { status: 'waived', waiveReason: 'Hardship' });
    await sub(c.plainMember.member.id, {}, d(addDays(today, 40))); // not yet owed
    const pay = (subscriptionId: string, amountMinor: number, extra = {}) =>
      p.subscriptionPayment.create({
        data: {
          tenantId,
          memberSubscriptionId: subscriptionId,
          amountMinor,
          method: 'cash',
          paidAt: now,
          recordedBy: fo,
          ...extra,
        },
      });
    await pay(partial.id, 2000);
    await pay(paid.id, 5000);
    await pay(paid.id, 999, { voidedAt: now, voidedBy: fl, voidReason: 'Typo' });

    // ---- attendance: three past Mondays ----
    const monday = (offset: number) =>
      p.meeting.create({
        data: { tenantId, type: 'monday', meetingDate: d(addDays(today, offset)), status: 'held' },
      });
    const m21 = await monday(-21);
    const m14 = await monday(-14);
    const m7 = await monday(-7);
    void m21;
    const attend = (meetingId: string, memberIds: string[]) =>
      p.attendanceRecord.createMany({
        data: memberIds.map((memberId) => ({
          tenantId,
          meetingId,
          memberId,
          checkedInAt: now,
          recordedBy: fo,
        })),
      });
    await attend(m7.id, [
      c.president.member.id,
      c.membershipLead.member.id,
      c.officer.member.id,
      c.financeLead.member.id,
    ]);
    await attend(m14.id, [c.president.member.id, c.membershipLead.member.id]);

    // ---- breakfast: one upcoming, one past ----
    const breakfast = async (offset: number) => {
      const meeting = await p.meeting.create({
        data: {
          tenantId,
          type: 'breakfast',
          meetingDate: d(addDays(today, offset)),
          theme: 'Faith at work',
        },
      });
      const event = await p.breakfastEvent.create({ data: { tenantId, meetingId: meeting.id } });
      const type = await p.ticketType.create({
        data: { tenantId, breakfastEventId: event.id, name: 'Standard', priceMinor: 3000 },
      });
      const ticket = (memberId: string, data: Record<string, unknown> = {}) =>
        p.breakfastTicket.create({
          data: {
            tenantId,
            breakfastEventId: event.id,
            ticketTypeId: type.id,
            memberId,
            amountDueMinor: 3000,
            ...data,
          },
        });
      return { meeting, ticket };
    };
    const next = await breakfast(5);
    breakfastMeetingId = next.meeting.id;
    const t1 = await next.ticket(c.president.member.id, { amountPaidMinor: 3000, status: 'paid' });
    const t2 = await next.ticket(c.membershipLead.member.id, {
      amountPaidMinor: 1000,
      status: 'partial',
    });
    await next.ticket(c.plainMember.member.id);
    await next.ticket(c.officer.member.id, { status: 'cancelled', cancelReason: 'Travelling' });
    const past = await breakfast(-3);
    await past.ticket(c.financeOfficer.member.id);
    for (const [t, amountMinor] of [
      [t1, 3000],
      [t2, 1000],
    ] as const)
      await p.ticketPayment.create({
        data: {
          tenantId,
          breakfastTicketId: t.id,
          amountMinor,
          method: 'mobile_money',
          paidAt: now,
          recordedBy: fo,
        },
      });

    // ---- follow-ups ----
    const membership = c.departments.Membership.id;
    const fu = (data: Record<string, unknown>) =>
      p.followUp.create({
        data: {
          tenantId,
          unitId: membership,
          memberId: c.plainMember.member.id,
          reason: 'general',
          createdBy: c.membershipLead.member.userId!,
          ...data,
        } as never,
      });
    await fu({
      assigneeMemberId: c.officer.member.id,
      status: 'assigned',
      dueDate: d(addDays(today, -1)),
    });
    await fu({ status: 'pending', dueDate: d(addDays(today, 3)) });
    await fu({
      assigneeMemberId: c.officer.member.id,
      status: 'completed',
      dueDate: d(addDays(today, -2)),
      completedAt: now,
      outcomeNote: 'Spoke to them',
    });
    await fu({
      unitId: c.departments.Finance.id,
      assigneeMemberId: c.financeOfficer.member.id,
      status: 'in_progress',
      dueDate: d(addDays(today, 1)),
    });

    // ---- tasks ----
    const task = (unitId: string, data: Record<string, unknown>) =>
      p.task.create({
        data: { tenantId, unitId, title: 'Task', createdBy: fl, ...data } as never,
      });
    const k1 = await task(membership, { status: 'todo', dueDate: d(addDays(today, -2)) });
    await task(c.departments.Finance.id, { status: 'in_progress' });
    await task(c.departments.Finance.id, { status: 'completed', completedAt: now });
    await task(membership, { status: 'cancelled' });
    await p.taskAssignee.create({
      data: { tenantId, taskId: k1.id, memberId: c.plainMember.member.id, assignedBy: fl },
    });

    // ---- ledger ----
    const cat = (direction: 'income' | 'expense') =>
      p.financeCategory.create({ data: { tenantId, name: `C-${direction}`, direction } });
    const income = await cat('income');
    const expense = await cat('expense');
    const entry = (
      category: { id: string; direction: 'income' | 'expense' },
      amountMinor: number,
      entryDate: string,
      extra = {},
    ) =>
      p.financeEntry.create({
        data: {
          tenantId,
          direction: category.direction,
          categoryId: category.id,
          amountMinor,
          currency: 'GHS',
          entryDate: d(entryDate),
          description: 'Entry',
          recordedBy: fo,
          ...extra,
        },
      });
    const big = await entry(income, 10000, today);
    await p.financeEntry.update({
      where: { id: big.id },
      data: { verifiedAt: now, verifiedBy: fl },
    });
    await entry(expense, 4000, today);
    await entry(income, 500, today, { voidedAt: now, voidedBy: fo, voidReason: 'Duplicate' });
    await entry(income, 7777, `${Number(today.slice(0, 4)) - 1}-12-15`);
  });
  afterAll(() => teardown(ctx));

  const get = (agent: (typeof c)['president']['agent'], name: string) =>
    agent.get(`/api/v1/dashboards/${name}`);

  it('each dashboard is guarded by its permission; everyone has their own', async () => {
    await get(c.plainMember.agent, 'executive').expect(403);
    await get(c.plainMember.agent, 'membership').expect(403);
    await get(c.plainMember.agent, 'finance').expect(403);
    await get(c.plainMember.agent, 'me').expect(200);
    await get(c.financeOfficer.agent, 'executive').expect(403);
    await get(c.financeOfficer.agent, 'finance').expect(200);
    await get(c.membershipLead.agent, 'finance').expect(403);
    await get(c.membershipLead.agent, 'membership').expect(200);
    const sec = await makeMember(ctx.prisma, c.tenant.id, {
      login: true,
      role: 'secretary',
      unitId: c.root.id,
    });
    const secretary = await loginAs(ctx.app, sec.phone);
    await get(secretary, 'finance').expect(403);
    // DL-064: the Secretary's executive dashboard has no finance widget.
    const exec = (await get(secretary, 'executive').expect(200)).body;
    expect(exec.finance).toBeUndefined();
    expect(exec.members).toBeDefined();
    await get(secretary, 'me').expect(200);
  });

  it('executive: every widget matches the records, finance labelled as recorded', async () => {
    const res = await get(c.president.agent, 'executive').expect(200);
    const b = res.body;
    expect(b.asOf).toBe(today);
    expect(b.currency).toBe('GHS');
    // 6 active (makeChapter) + 1 secretary from the previous test; deleted member not counted.
    expect(b.members.byStatus).toMatchObject({ active: 7, pending: 1, inactive: 1, archived: 0 });
    expect(b.members.joinedThisMonth).toBe(1);
    expect(b.dues).toEqual({
      dueMinor: 15000,
      paidMinor: 7000,
      outstandingMinor: 8000,
      outstandingCount: 2,
      pendingVerificationCount: 0,
      waivedCount: 1,
      collectedThisMonthMinor: 7000,
    });
    expect(b.attendance.lastMonday).toMatchObject({ date: addDays(today, -7), members: 4 });
    expect(b.attendance.previousMonday).toMatchObject({ date: addDays(today, -14), members: 2 });
    expect(b.attendance.activeMembers).toBe(7);
    // Missed all three Mondays: Finance Officer, plain member; the secretary joined with no date.
    expect(b.attendance.absentees.consecutive).toBe(3);
    expect(b.attendance.absentees.count).toBe(3);
    expect(b.breakfast).toEqual({
      next: {
        meetingId: breakfastMeetingId,
        date: addDays(today, 5),
        theme: 'Faith at work',
        registered: 3,
        paid: 1,
        dueMinor: 9000,
        paidMinor: 4000,
      },
      outstandingCount: 2,
      outstandingMinor: 5000,
    });
    expect(b.followUps).toEqual({
      open: { pending: 1, assigned: 1, in_progress: 1, rescheduled: 0 },
      overdue: 1,
      closedThisMonth: 1,
    });
    expect(b.tasks).toEqual({
      byStatus: { todo: 1, in_progress: 1, under_review: 0, completed: 1, cancelled: 1 },
      overdue: 1,
      completedThisMonth: 1,
    });
    expect(b.finance).toEqual({
      monthToDate: { incomeMinor: 10000, expenseMinor: 4000, netMinor: 6000 },
      yearToDate: { incomeMinor: 10000, expenseMinor: 4000, netMinor: 6000 },
      unverifiedCount: 2,
      receiptsThisMonth: { duesMinor: 7000, ticketsMinor: 4000 },
      note: NOT_A_BANK_BALANCE,
    });
  });

  it('no figure is ever labelled a balance', async () => {
    const keys: string[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) {
          keys.push(k);
          walk(x);
        }
    };
    for (const [agent, name] of [
      [c.president.agent, 'executive'],
      [c.financeLead.agent, 'finance'],
      [c.membershipLead.agent, 'membership'],
      [c.plainMember.agent, 'me'],
    ] as const)
      walk((await get(agent, name).expect(200)).body);
    expect(keys.filter((k) => /balance/i.test(k))).toEqual([]);
  });

  it('membership dashboard has no finance and shows follow-ups', async () => {
    const b = (await get(c.membershipLead.agent, 'membership').expect(200)).body;
    expect(b.finance).toBeUndefined();
    expect(b.members.byStatus.active).toBe(7);
    expect(b.attendance.lastMonday.members).toBe(4);
    expect(b.followUps.overdue).toBe(1);
  });

  it('finance dashboard: ledger by category and month, beside dues and tickets', async () => {
    const b = (await get(c.financeOfficer.agent, 'finance').expect(200)).body;
    expect(b.finance.yearToDate.netMinor).toBe(6000);
    expect(b.finance.note).toBe(NOT_A_BANK_BALANCE);
    expect(
      b.byCategory.map((r: { label: string; netMinor: number }) => [r.label, r.netMinor]),
    ).toEqual(
      expect.arrayContaining([
        ['C-income', 10000],
        ['C-expense', -4000],
      ]),
    );
    expect(b.byCategory).toHaveLength(2);
    expect(b.byMonth).toHaveLength(12);
    expect(b.byMonth.at(-1)).toMatchObject({
      key: today.slice(0, 7),
      incomeMinor: 10000,
      expenseMinor: 4000,
    });
    expect(b.dues.outstandingMinor).toBe(8000);
    expect(b.breakfast.outstandingMinor).toBe(5000);
  });

  it("member dashboard shows only the caller's own records", async () => {
    const b = (await get(c.plainMember.agent, 'me').expect(200)).body;
    expect(b.member.id).toBe(c.plainMember.member.id);
    expect(b.dues).toEqual({ outstandingCount: 1, outstandingMinor: 5000 });
    expect(b.attendance).toEqual({ mondaysHeld: 3, attended: 0 });
    expect(b.upcoming.map((m: { meetingId: string }) => m.meetingId)).toEqual([breakfastMeetingId]);
    expect(b.tickets).toEqual([
      {
        meetingId: breakfastMeetingId,
        date: addDays(today, 5),
        status: 'unpaid',
        dueMinor: 3000,
        paidMinor: 0,
      },
    ]);
    expect(b.tasks).toEqual({ open: 1, overdue: 1 });
    expect(b.followUps).toEqual({ open: 0, overdue: 0 });

    const officer = (await get(c.officer.agent, 'me').expect(200)).body;
    expect(officer.attendance).toEqual({ mondaysHeld: 3, attended: 1 });
    expect(officer.followUps).toEqual({ open: 1, overdue: 1 });
    expect(officer.tickets).toEqual([]); // cancelled ticket left out
  });

  it("another chapter's dashboards see none of this chapter's records", async () => {
    const b = (await get(other.president.agent, 'executive').expect(200)).body;
    expect(b.members.byStatus.active).toBe(6);
    expect(b.dues.dueMinor).toBe(0);
    expect(b.breakfast.next).toBeNull();
    expect(b.followUps.overdue).toBe(0);
    expect(b.tasks.byStatus.todo).toBe(0);
    expect(b.finance.yearToDate.incomeMinor).toBe(0);
    expect(b.attendance.lastMonday).toBeNull();
  });
});
