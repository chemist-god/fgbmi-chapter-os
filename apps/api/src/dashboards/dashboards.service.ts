import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  addDays,
  FOLLOW_UP_CLOSED,
  FOLLOW_UP_STATUSES,
  MEMBER_STATUSES,
  NOT_A_BANK_BALANCE,
  startOfDayInZone,
  TASK_CLOSED,
  TASK_STATUSES,
  todayInZone,
  type AttendanceWidget,
  type BreakfastWidget,
  type DuesWidget,
  type ExecutiveDashboard,
  type FinanceDashboard,
  type FinanceTotals,
  type FinanceWidget,
  type FollowUpStatus,
  type FollowUpsWidget,
  type MemberDashboard,
  type MembersWidget,
  type MembershipDashboard,
  type MemberStatus,
  type TasksWidget,
  type TaskStatus,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AttendanceService } from '../attendance/attendance.service';
import { FinanceService } from '../finance/finance.service';
import { AnnouncementsService } from '../announcements/announcements.service';
import { dateIn, dateOut } from '../common/util';
import { can, type Actor } from '../policy/policy';

/** How many absentees the dashboard lists; the full list is on the attendance page. */
const ABSENTEE_PREVIEW = 6;
/** Monday meetings counted on a member's own dashboard. */
const MEMBER_RECENT_MONDAYS = 8;
const UPCOMING = 3;
const LATEST_ANNOUNCEMENTS = 3;

const FU_CLOSED = [...FOLLOW_UP_CLOSED];
const T_CLOSED = [...TASK_CLOSED];

/** The calendar context every widget shares: today, month and year starts, in the chapter's zone. */
interface Clock {
  today: string;
  monthStart: string;
  yearStart: string;
  /** Instants for timestamp columns (payments' paidAt, completedAt). */
  monthStartAt: Date;
  tomorrowAt: Date;
  currency: string;
}

const tenantPaths = (actor: Actor, permission: 'tasks.manage' | 'follow_ups.manage') => [
  ...new Set(actor.grants.filter((g) => g.permission === permission).map((g) => g.unitPath)),
];

/**
 * Dashboards (Brief-2 §5 Module 12, ROADMAP M5). Every figure is a query over stored records; a
 * widget is computed only when the caller holds the permission that guards its data, so a
 * dashboard never shows more than the screens behind it (RBAC §3).
 */
@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly finance: FinanceService,
    private readonly announcements: AnnouncementsService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async clock(actor: Actor): Promise<Clock> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const today = todayInZone(tenant.timezone);
    const monthStart = `${today.slice(0, 7)}-01`;
    return {
      today,
      monthStart,
      yearStart: `${today.slice(0, 4)}-01-01`,
      monthStartAt: startOfDayInZone(monthStart, tenant.timezone),
      tomorrowAt: startOfDayInZone(addDays(today, 1), tenant.timezone),
      currency: tenant.currency,
    };
  }

  // ---------- widgets ----------

  private async members(actor: Actor, c: Clock): Promise<MembersWidget> {
    const db = this.db(actor);
    const [groups, joined] = await Promise.all([
      db.member.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
      db.member.count({
        where: { deletedAt: null, joinDate: { gte: dateIn(c.monthStart)!, lte: dateIn(c.today)! } },
      }),
    ]);
    const byStatus = Object.fromEntries(MEMBER_STATUSES.map((s) => [s, 0])) as Record<
      MemberStatus,
      number
    >;
    for (const g of groups) byStatus[g.status] = g._count._all;
    return { byStatus, joinedThisMonth: joined };
  }

  private async dues(actor: Actor, c: Clock): Promise<DuesWidget> {
    const db = this.db(actor);
    const [groups, collected] = await Promise.all([
      db.memberSubscription.groupBy({
        by: ['status'],
        where: { periodStart: { lte: dateIn(c.today)! }, member: { deletedAt: null } },
        _count: { _all: true },
        _sum: { amountDueMinor: true, amountPaidMinor: true },
      }),
      db.subscriptionPayment.aggregate({
        where: { voidedAt: null, paidAt: { gte: c.monthStartAt, lt: c.tomorrowAt } },
        _sum: { amountMinor: true },
      }),
    ]);
    const w: DuesWidget = {
      dueMinor: 0,
      paidMinor: 0,
      outstandingMinor: 0,
      outstandingCount: 0,
      pendingVerificationCount: 0,
      waivedCount: 0,
      collectedThisMonthMinor: collected._sum.amountMinor ?? 0,
    };
    for (const g of groups) {
      const due = g._sum.amountDueMinor ?? 0;
      const paid = g._sum.amountPaidMinor ?? 0;
      if (g.status === 'waived') {
        w.waivedCount = g._count._all;
        continue;
      }
      w.dueMinor += due;
      w.paidMinor += paid;
      if (g.status === 'unpaid' || g.status === 'partial') {
        w.outstandingCount += g._count._all;
        w.outstandingMinor += due - paid;
      }
      if (g.status === 'pending_verification') w.pendingVerificationCount = g._count._all;
    }
    return w;
  }

  private async attendanceWidget(actor: Actor): Promise<AttendanceWidget> {
    const [trend, absentees, activeMembers] = await Promise.all([
      this.attendance.trend(actor, {}),
      this.attendance.absentees(actor),
      this.db(actor).member.count({ where: { status: 'active', deletedAt: null } }),
    ]);
    const mondays = trend.filter((p) => p.type === 'monday');
    return {
      lastMonday: mondays.at(-1) ?? null,
      previousMonday: mondays.at(-2) ?? null,
      activeMembers,
      trend,
      absentees: {
        consecutive: absentees.consecutive,
        count: absentees.members.length,
        members: absentees.members.slice(0, ABSENTEE_PREVIEW),
      },
    };
  }

  private async breakfast(actor: Actor, c: Clock): Promise<BreakfastWidget> {
    const db = this.db(actor);
    const upcoming: Prisma.BreakfastEventWhereInput = {
      meeting: { status: { not: 'cancelled' }, meetingDate: { gte: dateIn(c.today)! } },
    };
    const [next, outstanding] = await Promise.all([
      db.breakfastEvent.findFirst({
        where: upcoming,
        include: { meeting: true },
        orderBy: { meeting: { meetingDate: 'asc' } },
      }),
      db.breakfastTicket.aggregate({
        where: {
          event: upcoming,
          status: { in: ['unpaid', 'partial'] },
          member: { deletedAt: null },
        },
        _count: { _all: true },
        _sum: { amountDueMinor: true, amountPaidMinor: true },
      }),
    ]);
    let nextWidget: BreakfastWidget['next'] = null;
    if (next) {
      const groups = await db.breakfastTicket.groupBy({
        by: ['status'],
        where: {
          breakfastEventId: next.id,
          status: { not: 'cancelled' },
          member: { deletedAt: null },
        },
        _count: { _all: true },
        _sum: { amountDueMinor: true, amountPaidMinor: true },
      });
      nextWidget = {
        meetingId: next.meetingId,
        date: dateOut(next.meeting.meetingDate)!,
        theme: next.meeting.theme,
        registered: groups.reduce((n, g) => n + g._count._all, 0),
        paid: groups.find((g) => g.status === 'paid')?._count._all ?? 0,
        dueMinor: groups.reduce((n, g) => n + (g._sum.amountDueMinor ?? 0), 0),
        paidMinor: groups.reduce((n, g) => n + (g._sum.amountPaidMinor ?? 0), 0),
      };
    }
    return {
      next: nextWidget,
      outstandingCount: outstanding._count._all,
      outstandingMinor:
        (outstanding._sum.amountDueMinor ?? 0) - (outstanding._sum.amountPaidMinor ?? 0),
    };
  }

  /** Chapter-wide with `follow_ups.read`; otherwise the subtrees the caller manages. */
  private async followUps(actor: Actor, c: Clock): Promise<FollowUpsWidget | undefined> {
    let scope: Prisma.FollowUpWhereInput;
    if (can(actor, 'follow_ups.read')) scope = {};
    else {
      const paths = tenantPaths(actor, 'follow_ups.manage');
      if (!paths.length) return undefined;
      scope = { unit: { OR: paths.map((p) => ({ path: { startsWith: p } })) } };
    }
    const db = this.db(actor);
    const base: Prisma.FollowUpWhereInput = { AND: [scope, { member: { deletedAt: null } }] };
    const [groups, overdue, closed] = await Promise.all([
      db.followUp.groupBy({
        by: ['status'],
        where: { AND: [base, { status: { notIn: FU_CLOSED } }] },
        _count: { _all: true },
      }),
      db.followUp.count({
        where: { AND: [base, { status: { notIn: FU_CLOSED }, dueDate: { lt: dateIn(c.today)! } }] },
      }),
      db.followUp.count({
        where: {
          AND: [
            base,
            { status: { in: FU_CLOSED }, completedAt: { gte: c.monthStartAt, lt: c.tomorrowAt } },
          ],
        },
      }),
    ]);
    const open = Object.fromEntries(
      FOLLOW_UP_STATUSES.filter((s) => !FU_CLOSED.includes(s)).map((s) => [s, 0]),
    ) as Record<FollowUpStatus, number>;
    for (const g of groups) open[g.status] = g._count._all;
    return { open, overdue, closedThisMonth: closed };
  }

  /** Tasks in the subtrees the caller manages (`tasks.manage` is unit-scoped). */
  private async tasks(actor: Actor, c: Clock): Promise<TasksWidget | undefined> {
    const paths = tenantPaths(actor, 'tasks.manage');
    if (!paths.length) return undefined;
    const scope: Prisma.TaskWhereInput = {
      unit: { OR: paths.map((p) => ({ path: { startsWith: p } })) },
    };
    const db = this.db(actor);
    const [groups, overdue, completed] = await Promise.all([
      db.task.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
      db.task.count({
        where: { AND: [scope, { status: { notIn: T_CLOSED }, dueDate: { lt: dateIn(c.today)! } }] },
      }),
      db.task.count({
        where: {
          AND: [
            scope,
            { status: 'completed', completedAt: { gte: c.monthStartAt, lt: c.tomorrowAt } },
          ],
        },
      }),
    ]);
    const byStatus = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<
      TaskStatus,
      number
    >;
    for (const g of groups) byStatus[g.status] = g._count._all;
    return { byStatus, overdue, completedThisMonth: completed };
  }

  private async ledgerTotals(actor: Actor, from: string, to: string): Promise<FinanceTotals> {
    const groups = await this.db(actor).financeEntry.groupBy({
      by: ['direction'],
      where: { voidedAt: null, entryDate: { gte: dateIn(from)!, lte: dateIn(to)! } },
      _sum: { amountMinor: true },
    });
    const incomeMinor = groups.find((g) => g.direction === 'income')?._sum.amountMinor ?? 0;
    const expenseMinor = groups.find((g) => g.direction === 'expense')?._sum.amountMinor ?? 0;
    return { incomeMinor, expenseMinor, netMinor: incomeMinor - expenseMinor };
  }

  private async financeWidget(actor: Actor, c: Clock): Promise<FinanceWidget> {
    const db = this.db(actor);
    const paidAt = { gte: c.monthStartAt, lt: c.tomorrowAt };
    const [monthToDate, yearToDate, unverifiedCount, dues, tickets] = await Promise.all([
      this.ledgerTotals(actor, c.monthStart, c.today),
      this.ledgerTotals(actor, c.yearStart, c.today),
      db.financeEntry.count({ where: { voidedAt: null, verifiedAt: null } }),
      db.subscriptionPayment.aggregate({
        where: { voidedAt: null, paidAt },
        _sum: { amountMinor: true },
      }),
      db.ticketPayment.aggregate({
        where: { voidedAt: null, paidAt },
        _sum: { amountMinor: true },
      }),
    ]);
    return {
      monthToDate,
      yearToDate,
      unverifiedCount,
      receiptsThisMonth: {
        duesMinor: dues._sum.amountMinor ?? 0,
        ticketsMinor: tickets._sum.amountMinor ?? 0,
      },
      note: NOT_A_BANK_BALANCE,
    };
  }

  // ---------- dashboards ----------

  async executive(actor: Actor): Promise<ExecutiveDashboard> {
    const c = await this.clock(actor);
    const [members, dues, attendance, breakfast, followUps, tasks, finance] = await Promise.all([
      can(actor, 'members.read') ? this.members(actor, c) : undefined,
      can(actor, 'subscriptions.read') ? this.dues(actor, c) : undefined,
      can(actor, 'analytics.attendance') ? this.attendanceWidget(actor) : undefined,
      can(actor, 'breakfast.read') ? this.breakfast(actor, c) : undefined,
      this.followUps(actor, c),
      this.tasks(actor, c),
      can(actor, 'dashboard.finance') ? this.financeWidget(actor, c) : undefined,
    ]);
    return {
      asOf: c.today,
      currency: c.currency,
      members,
      dues,
      attendance,
      breakfast,
      followUps,
      tasks,
      finance,
    };
  }

  async membership(actor: Actor): Promise<MembershipDashboard> {
    const c = await this.clock(actor);
    const [members, attendance, dues, followUps] = await Promise.all([
      this.members(actor, c),
      can(actor, 'analytics.attendance') ? this.attendanceWidget(actor) : undefined,
      can(actor, 'subscriptions.read') ? this.dues(actor, c) : undefined,
      this.followUps(actor, c),
    ]);
    return { asOf: c.today, currency: c.currency, members, attendance, dues, followUps };
  }

  async financeDashboard(actor: Actor): Promise<FinanceDashboard> {
    const c = await this.clock(actor);
    const [y, m] = c.today.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 12, 1)).toISOString().slice(0, 10);
    const [finance, byCategory, byMonth, dues, breakfast] = await Promise.all([
      this.financeWidget(actor, c),
      this.finance.summary(actor, { from: c.yearStart, to: c.today, groupBy: 'category' }),
      this.finance.summary(actor, { from: first, to: c.today, groupBy: 'month' }),
      can(actor, 'subscriptions.read') ? this.dues(actor, c) : undefined,
      can(actor, 'breakfast.read') ? this.breakfast(actor, c) : undefined,
    ]);
    return {
      asOf: c.today,
      currency: c.currency,
      finance,
      byCategory: byCategory.rows,
      byMonth: byMonth.rows,
      dues,
      breakfast,
    };
  }

  /** The caller's own records only; every authenticated user may see their own. */
  async me(actor: Actor): Promise<MemberDashboard> {
    const c = await this.clock(actor);
    const db = this.db(actor);
    const today = dateIn(c.today)!;
    const upcomingMeetings = await db.meeting.findMany({
      where: { status: { not: 'cancelled' }, meetingDate: { gte: today } },
      orderBy: { meetingDate: 'asc' },
      take: UPCOMING,
    });
    const upcoming = upcomingMeetings.map((mt) => ({
      meetingId: mt.id,
      date: dateOut(mt.meetingDate)!,
      type: mt.type,
      theme: mt.theme,
    }));
    const announcements = await this.announcements.latest(actor, LATEST_ANNOUNCEMENTS);
    const member = actor.memberId
      ? await db.member.findFirst({ where: { id: actor.memberId, deletedAt: null } })
      : null;
    if (!member)
      return {
        asOf: c.today,
        currency: c.currency,
        member: null,
        dues: null,
        attendance: null,
        upcoming,
        tickets: [],
        tasks: { open: 0, overdue: 0 },
        followUps: { open: 0, overdue: 0 },
        announcements,
      };

    const mondays = await db.meeting.findMany({
      where: {
        type: 'monday',
        status: { not: 'cancelled' },
        meetingDate: { lt: today, ...(member.joinDate ? { gte: member.joinDate } : {}) },
      },
      orderBy: { meetingDate: 'desc' },
      take: MEMBER_RECENT_MONDAYS,
      select: { id: true },
    });
    const [dues, attended, tickets, openTasks, overdueTasks, openFollowUps, overdueFollowUps] =
      await Promise.all([
        db.memberSubscription.aggregate({
          where: {
            memberId: member.id,
            periodStart: { lte: today },
            status: { in: ['unpaid', 'partial'] },
          },
          _count: { _all: true },
          _sum: { amountDueMinor: true, amountPaidMinor: true },
        }),
        db.attendanceRecord.count({
          where: {
            memberId: member.id,
            deletedAt: null,
            meetingId: { in: mondays.map((x) => x.id) },
          },
        }),
        db.breakfastTicket.findMany({
          where: {
            memberId: member.id,
            status: { not: 'cancelled' },
            event: { meeting: { status: { not: 'cancelled' }, meetingDate: { gte: today } } },
          },
          include: { event: { include: { meeting: true } } },
          orderBy: { event: { meeting: { meetingDate: 'asc' } } },
        }),
        db.task.count({
          where: { assignees: { some: { memberId: member.id } }, status: { notIn: T_CLOSED } },
        }),
        db.task.count({
          where: {
            assignees: { some: { memberId: member.id } },
            status: { notIn: T_CLOSED },
            dueDate: { lt: today },
          },
        }),
        db.followUp.count({
          where: { assigneeMemberId: member.id, status: { notIn: FU_CLOSED } },
        }),
        db.followUp.count({
          where: {
            assigneeMemberId: member.id,
            status: { notIn: FU_CLOSED },
            dueDate: { lt: today },
          },
        }),
      ]);
    return {
      asOf: c.today,
      currency: c.currency,
      member: {
        id: member.id,
        firstName: member.firstName,
        memberNumber: member.memberNumber,
        status: member.status,
      },
      dues: {
        outstandingCount: dues._count._all,
        outstandingMinor: (dues._sum.amountDueMinor ?? 0) - (dues._sum.amountPaidMinor ?? 0),
      },
      attendance: { mondaysHeld: mondays.length, attended },
      upcoming,
      tickets: tickets.map((t) => ({
        meetingId: t.event.meetingId,
        date: dateOut(t.event.meeting.meetingDate)!,
        status: t.status,
        dueMinor: t.amountDueMinor,
        paidMinor: t.amountPaidMinor,
      })),
      tasks: { open: openTasks, overdue: overdueTasks },
      followUps: { open: openFollowUps, overdue: overdueFollowUps },
      announcements,
    };
  }
}
