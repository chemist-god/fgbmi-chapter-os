export const MEMBER_STATUSES = [
  'pending',
  'active',
  'inactive',
  'suspended',
  'transferred',
  'archived',
] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

/** Statuses a newly registered member may start in. */
export const INITIAL_MEMBER_STATUSES = ['pending', 'active'] as const;

/**
 * Allowed membership status changes (DOMAIN_MODEL.md §3.2, DL-035). Every change goes through
 * the status endpoint with a reason and writes a status-history row. Awaiting Q14/Q15.
 */
export const MEMBER_STATUS_TRANSITIONS: Record<MemberStatus, readonly MemberStatus[]> = {
  pending: ['active', 'archived'],
  active: ['inactive', 'suspended', 'transferred', 'archived'],
  inactive: ['active', 'archived'],
  suspended: ['active', 'archived'],
  transferred: ['archived'],
  archived: ['active'],
};

export function canChangeMemberStatus(from: MemberStatus, to: MemberStatus): boolean {
  return MEMBER_STATUS_TRANSITIONS[from].includes(to);
}

/** Levels of the FGBMFI structure. Only chapters own members and operational records (DL-031). */
export const TENANT_LEVELS = ['organization', 'country', 'region', 'chapter'] as const;
export type TenantLevel = (typeof TENANT_LEVELS)[number];

export const GENDERS = ['male', 'female'] as const;
export type Gender = (typeof GENDERS)[number];

export const MEETING_TYPES = ['monday', 'breakfast', 'other'] as const;
export type MeetingType = (typeof MEETING_TYPES)[number];

export const MEETING_STATUSES = ['scheduled', 'held', 'cancelled'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

/** `geo` is reserved for the location-based check-in module. */
export const ATTENDANCE_METHODS = ['manual', 'qr', 'geo'] as const;
export type AttendanceMethod = (typeof ATTENDANCE_METHODS)[number];

export const CARD_STATUSES = ['pending', 'issued', 'lost', 'revoked'] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const SUBSCRIPTION_PERIODS = ['monthly', 'annual'] as const;
export type SubscriptionPeriod = (typeof SUBSCRIPTION_PERIODS)[number];

export const SUBSCRIPTION_STATUSES = [
  'unpaid',
  'partial',
  'paid',
  'waived',
  'pending_verification',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** Brief-2 display labels. `unpaid` is shown as Outstanding. */
export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  unpaid: 'Outstanding',
  partial: 'Partially paid',
  paid: 'Paid',
  waived: 'Waived',
  pending_verification: 'Pending verification',
};

export const TICKET_STATUSES = [
  'unpaid',
  'partial',
  'paid',
  'pending_verification',
  'cancelled',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  unpaid: 'Not paid',
  partial: 'Partly paid',
  paid: 'Paid',
  pending_verification: 'Pending verification',
  cancelled: 'Cancelled',
};

/** Ticket status: the dues rule, with `cancelled` closed the way `waived` is (DL-042). */
export function deriveTicketStatus(input: {
  current: TicketStatus;
  amountDueMinor: number;
  paidMinor: number;
  verifiedMinor: number;
  requireVerification: boolean;
}): TicketStatus {
  if (input.current === 'cancelled') return 'cancelled';
  return deriveSubscriptionStatus({ ...input, current: 'unpaid' }) as TicketStatus;
}

/**
 * Obligation status from what was paid (DL-039, DL-040). With verification required, only
 * verified payments count; an obligation with payments but none verified is pending.
 */
export function deriveSubscriptionStatus(input: {
  current: SubscriptionStatus;
  amountDueMinor: number;
  paidMinor: number;
  verifiedMinor: number;
  requireVerification: boolean;
}): SubscriptionStatus {
  if (input.current === 'waived') return 'waived';
  const counted = input.requireVerification ? input.verifiedMinor : input.paidMinor;
  if (counted >= input.amountDueMinor) return 'paid';
  if (counted > 0) return 'partial';
  return input.paidMinor > 0 ? 'pending_verification' : 'unpaid';
}

export const PAYMENT_METHODS = ['cash', 'mobile_money', 'bank_transfer', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const UNIT_TYPES = ['chapter', 'department', 'sub_unit'] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

export const IMPORT_KINDS = ['members'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const IMPORT_STATUSES = ['uploaded', 'previewed', 'committed', 'reverted'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

export const IMPORT_ROW_OUTCOMES = ['new', 'duplicate', 'error'] as const;
export type ImportRowOutcome = (typeof IMPORT_ROW_OUTCOMES)[number];

export const INVITATION_PURPOSES = ['invite', 'reset'] as const;
export type InvitationPurpose = (typeof INVITATION_PURPOSES)[number];

// ---------- follow-ups (M3, DL-047) ----------
export const FOLLOW_UP_REASONS = [
  'subscription',
  'breakfast_ticket',
  'info_verification',
  'absence',
  'general',
] as const;
export type FollowUpReason = (typeof FOLLOW_UP_REASONS)[number];

export const FOLLOW_UP_REASON_LABELS: Record<FollowUpReason, string> = {
  subscription: 'Unpaid dues',
  breakfast_ticket: 'Unpaid breakfast ticket',
  info_verification: 'Check member details',
  absence: 'Missed meetings',
  general: 'General',
};

/** Reasons whose follow-up points at a record: dues obligation or breakfast ticket. */
export const FOLLOW_UP_RELATED_REASONS: readonly FollowUpReason[] = [
  'subscription',
  'breakfast_ticket',
];

export const FOLLOW_UP_STATUSES = [
  'pending',
  'assigned',
  'in_progress',
  'completed',
  'unsuccessful',
  'rescheduled',
] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export const FOLLOW_UP_STATUS_LABELS: Record<FollowUpStatus, string> = {
  pending: 'Not assigned',
  assigned: 'Assigned',
  in_progress: 'In progress',
  completed: 'Completed',
  unsuccessful: 'Unsuccessful',
  rescheduled: 'Rescheduled',
};

/** Closed follow-ups are never overdue and don't block a new one for the same matter. */
export const FOLLOW_UP_CLOSED: readonly FollowUpStatus[] = ['completed', 'unsuccessful'];

/**
 * Progress an assignee (or manager) may make. `pending` → `assigned` happens by assigning.
 * Completed is final; an unsuccessful follow-up can be rescheduled for another try.
 */
export const FOLLOW_UP_TRANSITIONS: Record<FollowUpStatus, readonly FollowUpStatus[]> = {
  pending: [],
  assigned: ['in_progress', 'completed', 'unsuccessful', 'rescheduled'],
  in_progress: ['completed', 'unsuccessful', 'rescheduled'],
  rescheduled: ['in_progress', 'completed', 'unsuccessful', 'rescheduled'],
  unsuccessful: ['rescheduled'],
  completed: [],
};

// ---------- tasks (M4, DL-048) ----------
export const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUSES = [
  'todo',
  'in_progress',
  'under_review',
  'completed',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  under_review: 'Under review',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const TASK_CLOSED: readonly TaskStatus[] = ['completed', 'cancelled'];

/** Every allowed move (DOMAIN_MODEL §3.8). */
export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  todo: ['in_progress', 'cancelled'],
  in_progress: ['under_review', 'cancelled'],
  under_review: ['completed', 'in_progress', 'cancelled'],
  completed: [],
  cancelled: [],
};

/** Moves an assignee may make; reviewing, completing and cancelling are for managers. */
export const TASK_ASSIGNEE_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  todo: ['in_progress'],
  in_progress: ['under_review'],
  under_review: [],
  completed: [],
  cancelled: [],
};

// ---------- announcements (M5, DL-049) ----------
export const ANNOUNCEMENT_AUDIENCES = ['all_members', 'staff'] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];
export const ANNOUNCEMENT_AUDIENCE_LABELS: Record<AnnouncementAudience, string> = {
  all_members: 'All members',
  staff: 'Office holders only',
};
export const ANNOUNCEMENT_STATUSES = ['draft', 'published', 'archived'] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

// ---------- finance (M5) ----------
export const FINANCE_DIRECTIONS = ['income', 'expense'] as const;
export type FinanceDirection = (typeof FINANCE_DIRECTIONS)[number];

/** Shown wherever ledger totals appear (DL-046): these are records, not the bank balance. */
export const NOT_A_BANK_BALANCE =
  'Recorded figures only, from entries made in Chapter OS. This is not the bank balance.';
