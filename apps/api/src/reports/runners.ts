import type { Prisma, PrismaClient, Tenant } from '@prisma/client';
import {
  addDays,
  ChapterSettings,
  ReportFilters,
  ReportKey,
  startOfDayInZone,
  SUBSCRIPTION_STATUS_LABELS,
  TASK_CLOSED,
  TASK_STATUS_LABELS,
  TICKET_STATUS_LABELS,
  todayInZone,
} from '@chapter-os/shared';
import { dateIn, dateOut } from '../common/util';
import type { Actor } from '../policy/policy';

export type ReportRow = Record<string, string | number | null>;
type Db = PrismaClient; // tenant-scoped client from prisma.forTenant()

/** Reports refuse to build more rows than this; narrow the filters instead. */
export const MAX_REPORT_ROWS = 20_000;

const fullName = (m: { firstName: string; middleName?: string | null; lastName: string }) =>
  [m.firstName, m.middleName, m.lastName].filter(Boolean).join(' ');

/** DATE column range, both ends inclusive. */
const dateRange = (f: { from?: string; to?: string }) =>
  f.from || f.to
    ? { ...(f.from ? { gte: dateIn(f.from)! } : {}), ...(f.to ? { lte: dateIn(f.to)! } : {}) }
    : undefined;

/** Timestamp range over whole calendar days in the chapter's time zone. */
const instantRange = (f: { from?: string; to?: string }, tz: string) =>
  f.from || f.to
    ? {
        ...(f.from ? { gte: startOfDayInZone(f.from, tz) } : {}),
        ...(f.to ? { lt: startOfDayInZone(addDays(f.to, 1), tz) } : {}),
      }
    : undefined;

/** Names behind user ids, from this chapter's member records. */
async function namesByUser(db: Db, userIds: (string | null)[]) {
  const ids = [...new Set(userIds.filter(Boolean))] as string[];
  if (!ids.length) return new Map<string, string>();
  const members = await db.member.findMany({ where: { userId: { in: ids } } });
  return new Map(members.map((m) => [m.userId!, fullName(m)]));
}

export interface ReportContext {
  tenant: Tenant;
  settings: ChapterSettings;
  /** For reports whose permission is unit-scoped (tasks): rows are limited to the actor's units. */
  actor: Actor;
}

type Runner<K extends ReportKey> = (
  db: Db,
  ctx: ReportContext,
  filters: ReportFilters<K>,
) => Promise<ReportRow[]>;

const membershipRegister: Runner<'membership-register'> = async (db, _ctx, f) => {
  const members = await db.member.findMany({
    where: {
      deletedAt: null,
      erasedAt: null,
      ...(f.status ? { status: f.status } : { status: { not: 'archived' } }),
      joinDate: dateRange(f),
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    take: MAX_REPORT_ROWS + 1,
  });
  return members.map((m) => ({
    memberNumber: m.memberNumber,
    firstName: m.firstName,
    middleName: m.middleName,
    lastName: m.lastName,
    status: m.status,
    phone: m.phone,
    email: m.email,
    gender: m.gender,
    dob: dateOut(m.dob),
    profession: m.profession,
    professionalCategory: m.professionalCategory,
    employer: m.employer,
    residentialAddress: m.residentialAddress,
    joinDate: dateOut(m.joinDate),
  }));
};

const membershipStatus: Runner<'membership-status'> = async (db, _ctx, f) => {
  const rows = await db.membershipStatusHistory.findMany({
    where: { toStatus: f.status, effectiveDate: dateRange(f) },
    include: { member: true },
    orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
    take: MAX_REPORT_ROWS + 1,
  });
  const names = await namesByUser(
    db,
    rows.map((r) => r.changedBy),
  );
  return rows.map((r) => ({
    effectiveDate: dateOut(r.effectiveDate),
    memberNumber: r.member.memberNumber,
    name: fullName(r.member),
    fromStatus: r.fromStatus,
    toStatus: r.toStatus,
    reason: r.reason,
    changedBy: r.changedBy ? (names.get(r.changedBy) ?? 'Unknown user') : 'System',
  }));
};

const subscriptionPayments: Runner<'subscription-payments'> = async (db, { tenant }, f) => {
  const where: Prisma.SubscriptionPaymentWhereInput = {
    paidAt: instantRange(f, tenant.timezone),
    method: f.method,
    ...(f.verified === 'yes' ? { verifiedAt: { not: null } } : {}),
    ...(f.verified === 'no' ? { verifiedAt: null } : {}),
    ...(f.voided === 'yes' ? { voidedAt: { not: null } } : {}),
    ...(f.voided === 'no' ? { voidedAt: null } : {}),
    ...(f.planId ? { subscription: { planId: f.planId } } : {}),
  };
  const payments = await db.subscriptionPayment.findMany({
    where,
    include: { subscription: { include: { member: true, plan: true } } },
    orderBy: { paidAt: 'desc' },
    take: MAX_REPORT_ROWS + 1,
  });
  const names = await namesByUser(
    db,
    payments.flatMap((p) => [p.recordedBy, p.verifiedBy]),
  );
  return payments.map((p) => ({
    paidAt: p.paidAt.toISOString(),
    memberNumber: p.subscription.member.memberNumber,
    name: fullName(p.subscription.member),
    plan: p.subscription.plan.name,
    periodStart: dateOut(p.subscription.periodStart),
    amount: p.amountMinor,
    method: p.method.replace('_', ' '),
    reference: p.reference,
    recordedBy: names.get(p.recordedBy) ?? 'Unknown user',
    verifiedAt: p.verifiedAt?.toISOString() ?? null,
    verifiedBy: p.verifiedBy ? (names.get(p.verifiedBy) ?? 'Unknown user') : null,
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidReason: p.voidReason,
  }));
};

const outstandingPayments: Runner<'outstanding-payments'> = async (db, { settings }, f) => {
  const counted = (s: { amountPaidMinor: number; amountVerifiedMinor: number }) =>
    settings['payments.require_verification'] ? s.amountVerifiedMinor : s.amountPaidMinor;
  const subs = await db.memberSubscription.findMany({
    where: {
      status: f.status ?? { in: ['unpaid', 'partial', 'pending_verification'] },
      planId: f.planId,
      periodStart: f.periodStart ? dateIn(f.periodStart)! : undefined,
      member: { deletedAt: null },
    },
    include: { member: true, plan: true },
    orderBy: [{ periodStart: 'desc' }, { member: { lastName: 'asc' } }],
    take: MAX_REPORT_ROWS + 1,
  });
  return subs.map((s) => ({
    memberNumber: s.member.memberNumber,
    name: fullName(s.member),
    phone: s.member.phone,
    plan: s.plan.name,
    periodStart: dateOut(s.periodStart),
    due: s.amountDueMinor,
    paid: s.amountPaidMinor,
    verified: s.amountVerifiedMinor,
    // Still owed, against what counts under the chapter's verification rule.
    outstanding: Math.max(0, s.amountDueMinor - counted(s)),
    status: SUBSCRIPTION_STATUS_LABELS[s.status],
  }));
};

const breakfastAttendees: Runner<'breakfast-attendees'> = async (db, { settings }, f) => {
  const tickets = await db.breakfastTicket.findMany({
    where: {
      status: f.status,
      member: { deletedAt: null },
      event: { meeting: { meetingDate: dateRange(f) } },
    },
    include: { member: true, ticketType: true, event: { include: { meeting: true } } },
    orderBy: [{ event: { meeting: { meetingDate: 'desc' } } }, { member: { lastName: 'asc' } }],
    take: MAX_REPORT_ROWS + 1,
  });
  const checkIns = await db.attendanceRecord.findMany({
    where: {
      deletedAt: null,
      meetingId: { in: [...new Set(tickets.map((t) => t.event.meetingId))] },
      memberId: { in: [...new Set(tickets.map((t) => t.memberId))] },
    },
    select: { meetingId: true, memberId: true },
  });
  const present = new Set(checkIns.map((a) => `${a.meetingId}:${a.memberId}`));
  const counted = (t: { amountPaidMinor: number; amountVerifiedMinor: number }) =>
    settings['payments.require_verification'] ? t.amountVerifiedMinor : t.amountPaidMinor;
  return tickets.map((t) => ({
    meetingDate: dateOut(t.event.meeting.meetingDate),
    memberNumber: t.member.memberNumber,
    name: fullName(t.member),
    phone: t.member.phone,
    ticketType: t.ticketType.name,
    due: t.amountDueMinor,
    paid: t.amountPaidMinor,
    verified: t.amountVerifiedMinor,
    outstanding: t.status === 'cancelled' ? 0 : Math.max(0, t.amountDueMinor - counted(t)),
    status: TICKET_STATUS_LABELS[t.status],
    checkedIn: present.has(`${t.event.meetingId}:${t.memberId}`) ? 'Yes' : 'No',
  }));
};

const breakfastPayments: Runner<'breakfast-payments'> = async (db, { tenant }, f) => {
  const payments = await db.ticketPayment.findMany({
    where: {
      paidAt: instantRange(f, tenant.timezone),
      method: f.method,
      ...(f.verified === 'yes' ? { verifiedAt: { not: null } } : {}),
      ...(f.verified === 'no' ? { verifiedAt: null } : {}),
      ...(f.voided === 'yes' ? { voidedAt: { not: null } } : {}),
      ...(f.voided === 'no' ? { voidedAt: null } : {}),
    },
    include: {
      ticket: {
        include: { member: true, ticketType: true, event: { include: { meeting: true } } },
      },
    },
    orderBy: { paidAt: 'desc' },
    take: MAX_REPORT_ROWS + 1,
  });
  const names = await namesByUser(
    db,
    payments.flatMap((p) => [p.recordedBy, p.verifiedBy]),
  );
  return payments.map((p) => ({
    paidAt: p.paidAt.toISOString(),
    meetingDate: dateOut(p.ticket.event.meeting.meetingDate),
    memberNumber: p.ticket.member.memberNumber,
    name: fullName(p.ticket.member),
    ticketType: p.ticket.ticketType.name,
    amount: p.amountMinor,
    method: p.method.replace('_', ' '),
    reference: p.reference,
    recordedBy: names.get(p.recordedBy) ?? 'Unknown user',
    verifiedAt: p.verifiedAt?.toISOString() ?? null,
    verifiedBy: p.verifiedBy ? (names.get(p.verifiedBy) ?? 'Unknown user') : null,
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidReason: p.voidReason,
  }));
};

const departmentMembership: Runner<'department-membership'> = async (db, { tenant }, f) => {
  let pathPrefix: string | undefined;
  if (f.unitId) {
    const unit = await db.orgUnit.findUnique({ where: { id: f.unitId } });
    // Unknown unit: an empty report rather than every unit.
    pathPrefix = unit?.path ?? '/no-such-unit/';
  }
  const today = dateIn(todayInZone(tenant.timezone))!;
  const current = { OR: [{ endDate: null }, { endDate: { gt: today } }] };
  const rows = await db.unitAssignment.findMany({
    where: {
      unit: pathPrefix ? { path: { startsWith: pathPrefix } } : undefined,
      member: { deletedAt: null },
      ...(f.current === 'yes' ? current : {}),
      ...(f.current === 'no' ? { endDate: { lte: today } } : {}),
    },
    include: { unit: true, member: true, role: true },
    orderBy: [{ unit: { path: 'asc' } }, { member: { lastName: 'asc' } }, { startDate: 'desc' }],
    take: MAX_REPORT_ROWS + 1,
  });
  return rows.map((a) => ({
    unit: a.unit.name,
    memberNumber: a.member.memberNumber,
    name: fullName(a.member),
    role: a.role.name,
    startDate: dateOut(a.startDate),
    endDate: dateOut(a.endDate),
  }));
};

/** Tasks in the subtrees where the actor holds tasks.manage, like the tasks screen (DL-071). */
const tasks: Runner<'tasks'> = async (db, { tenant, actor }, f) => {
  const managed = [
    ...new Set(actor.grants.filter((g) => g.permission === 'tasks.manage').map((g) => g.unitPath)),
  ];
  let paths = managed;
  if (f.unitId) {
    const unit = await db.orgUnit.findUnique({ where: { id: f.unitId } });
    // A unit outside the actor's subtrees (or unknown) gives an empty report, not an error.
    paths = unit && managed.some((p) => unit.path.startsWith(p)) ? [unit.path] : [];
  }
  if (!paths.length) return [];
  const today = todayInZone(tenant.timezone);
  const closed = [...TASK_CLOSED];
  const rows = await db.task.findMany({
    where: {
      unit: { OR: paths.map((p) => ({ path: { startsWith: p } })) },
      status: f.status,
      priority: f.priority,
      dueDate: dateRange(f),
      ...(f.overdue === 'yes'
        ? { AND: [{ status: { notIn: closed } }, { dueDate: { lt: dateIn(today)! } }] }
        : {}),
    },
    include: { unit: true, assignees: { include: { member: true } } },
    orderBy: [{ unit: { path: 'asc' } }, { dueDate: { sort: 'asc', nulls: 'last' } }],
    take: MAX_REPORT_ROWS + 1,
  });
  return rows.map((t) => {
    const due = dateOut(t.dueDate);
    return {
      unit: t.unit.name,
      title: t.title,
      priority: t.priority,
      status: TASK_STATUS_LABELS[t.status],
      dueDate: due,
      overdue: due && due < today && !closed.includes(t.status) ? 'Yes' : 'No',
      assignees: t.assignees
        .map((a) => fullName(a.member))
        .sort()
        .join(', '),
      createdAt: t.createdAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
    };
  });
};

const ledger =
  <K extends 'finance-income' | 'finance-expense'>(direction: 'income' | 'expense'): Runner<K> =>
  async (db, _ctx, f) => {
    const entries = await db.financeEntry.findMany({
      where: {
        direction,
        entryDate: dateRange(f),
        categoryId: f.categoryId,
        ...(f.verified === 'yes' ? { verifiedAt: { not: null } } : {}),
        ...(f.verified === 'no' ? { verifiedAt: null } : {}),
        ...(f.voided === 'yes' ? { voidedAt: { not: null } } : {}),
        ...(f.voided === 'no' ? { voidedAt: null } : {}),
      },
      include: { category: true, corrects: true },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
      take: MAX_REPORT_ROWS + 1,
    });
    const names = await namesByUser(
      db,
      entries.flatMap((e) => [e.recordedBy, e.verifiedBy]),
    );
    return entries.map((e) => ({
      entryDate: dateOut(e.entryDate),
      category: e.category.name,
      amount: e.amountMinor,
      description: e.description,
      reference: e.reference,
      receipt: e.attachmentFileId ? 'Yes' : 'No',
      recordedBy: names.get(e.recordedBy) ?? 'Unknown user',
      recordedAt: e.createdAt.toISOString(),
      verifiedAt: e.verifiedAt?.toISOString() ?? null,
      verifiedBy: e.verifiedBy ? (names.get(e.verifiedBy) ?? 'Unknown user') : null,
      voidedAt: e.voidedAt?.toISOString() ?? null,
      voidReason: e.voidReason,
      correctionOf: dateOut(e.corrects?.entryDate),
    }));
  };

const attendance: Runner<'attendance'> = async (db, _ctx, f) => {
  const records = await db.attendanceRecord.findMany({
    where: {
      deletedAt: null,
      meeting: { meetingDate: dateRange(f), type: f.type },
    },
    include: { meeting: true, member: true },
    orderBy: [{ meeting: { meetingDate: 'desc' } }, { member: { lastName: 'asc' } }],
    take: MAX_REPORT_ROWS + 1,
  });
  return records.map((r) => ({
    meetingDate: dateOut(r.meeting.meetingDate),
    meetingType: r.meeting.type,
    memberNumber: r.member.memberNumber,
    name: fullName(r.member),
    method: r.method,
    checkedInAt: r.checkedInAt.toISOString(),
  }));
};

export const RUNNERS: { [K in ReportKey]: Runner<K> } = {
  'membership-register': membershipRegister,
  'membership-status': membershipStatus,
  'subscription-payments': subscriptionPayments,
  'breakfast-attendees': breakfastAttendees,
  'breakfast-payments': breakfastPayments,
  'department-membership': departmentMembership,
  'outstanding-payments': outstandingPayments,
  tasks,
  'finance-income': ledger('income'),
  'finance-expense': ledger('expense'),
  attendance,
};
