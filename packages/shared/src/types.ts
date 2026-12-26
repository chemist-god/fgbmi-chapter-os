/** Response shapes shared by API and web. */
import type {
  AnnouncementAudience,
  AnnouncementStatus,
  AttendanceMethod,
  CardStatus,
  FinanceDirection,
  FollowUpReason,
  FollowUpStatus,
  Gender,
  MeetingStatus,
  MeetingType,
  MemberStatus,
  PaymentMethod,
  TenantLevel,
  SubscriptionPeriod,
  SubscriptionStatus,
  TaskPriority,
  TaskStatus,
  TicketStatus,
  UnitType,
} from './enums';
import type { PermissionKey, SelfPermission } from './permissions';

export interface ApiError {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}

export interface MeResponse {
  user: { id: string; email: string | null; phone: string | null; isPlatformAdmin: boolean };
  tenant: { id: string; name: string; slug: string; timezone: string; currency: string } | null;
  member: { id: string; memberNumber: string; firstName: string; lastName: string } | null;
  permissions: (PermissionKey | SelfPermission)[];
  assignments: { unitId: string; unitName: string; roleKey: string; roleName: string }[];
}

/** Basic member fields: visible to anyone with members.read. */
export interface MemberBasic {
  id: string;
  memberNumber: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  phone: string | null;
  status: MemberStatus;
  profession: string | null;
  professionalCategory: string | null;
  joinDate: string | null;
  hasLogin: boolean;
}

/** Sensitive fields: only with members.read_pii (or self). */
export interface MemberDetail extends MemberBasic {
  gender?: Gender | null;
  dob?: string | null;
  email?: string | null;
  employer?: string | null;
  residentialAddress?: string | null;
  photoUrl?: string | null;
  customFields?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface MemberStatusHistoryRow {
  id: string;
  fromStatus: MemberStatus | null;
  toStatus: MemberStatus;
  effectiveDate: string;
  reason: string;
  changedBy: string;
  at: string;
}

export interface SettingsView {
  chapter: {
    id: string;
    name: string;
    slug: string;
    timezone: string;
    currency: string;
    memberNumberPrefix: string | null;
    /** Organisation → … → this chapter */
    hierarchy: { id: string; name: string; level: TenantLevel }[];
  };
  settings: import('./schemas').ChapterSettings;
}

export interface UnitNode {
  id: string;
  parentId: string | null;
  name: string;
  type: UnitType;
  path: string;
  leadMemberId: string | null;
  children: UnitNode[];
}

export interface AssignmentRow {
  id: string;
  unitId: string;
  /** Set when listing a whole subtree. */
  unitName?: string;
  member: { id: string; firstName: string; lastName: string; memberNumber: string };
  role: { key: string; name: string };
  startDate: string;
  endDate: string | null;
}

export interface CardRow {
  id: string;
  memberId: string;
  cardNumber: string;
  qrToken: string;
  status: CardStatus;
  issuedAt: string | null;
  createdAt: string;
  /** The card this one replaced, if any (DL-038). */
  replacesCardId: string | null;
  printCount: number;
  lastPrintedAt: string | null;
}

/** GET /cards: a card with just enough of its member to find and print it. */
export interface CardListRow extends CardRow {
  member: {
    id: string;
    memberNumber: string;
    firstName: string;
    lastName: string;
    hasPhoto: boolean;
  };
}

export interface PlanRow {
  id: string;
  name: string;
  amountMinor: number;
  currency: string;
  period: SubscriptionPeriod;
  active: boolean;
}

export interface SubscriptionRow {
  id: string;
  member: {
    id: string;
    memberNumber: string;
    firstName: string;
    lastName: string;
    phone: string | null;
  };
  plan: { id: string; name: string; period: SubscriptionPeriod };
  periodStart: string;
  periodEnd: string;
  amountDueMinor: number;
  /** All non-void payments recorded. */
  amountPaidMinor: number;
  /** Of which verified. */
  amountVerifiedMinor: number;
  status: SubscriptionStatus;
  waiveReason: string | null;
}

export interface PaymentRow {
  id: string;
  amountMinor: number;
  method: PaymentMethod;
  reference: string | null;
  paidAt: string;
  recordedBy: string;
  voidedAt: string | null;
  voidReason: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
}

export interface MeetingRow {
  id: string;
  type: MeetingType;
  meetingDate: string;
  theme: string | null;
  speakerName: string | null;
  venue: string | null;
  status: MeetingStatus;
  attendanceCount?: number;
}

export interface AttendanceRow {
  id: string;
  meetingId: string;
  member: { id: string; memberNumber: string; firstName: string; lastName: string };
  checkedInAt: string;
  method: AttendanceMethod;
}

export interface CheckInResult {
  status: 'created' | 'existing' | 'restored';
  record: AttendanceRow;
}

export interface TrendPoint {
  meetingId: string;
  date: string;
  type: MeetingType;
  members: number;
  visitors: number;
}

export interface HeatmapDay {
  date: string;
  meetingId: string;
  type: MeetingType;
  attended: boolean;
}

export interface ImportSummary {
  id: string;
  kind: string;
  fileName: string;
  status: string;
  headers: string[];
  mapping: Record<string, string | null>;
  rowsTotal: number;
  counts: { new: number; duplicate: number; error: number; committed: number };
  duplicateOfImportId: string | null;
  createdAt: string;
}

export interface ImportPreviewRow {
  rowNumber: number;
  outcome: 'new' | 'duplicate' | 'error';
  issues: string[];
  normalised: Record<string, unknown> | null;
  raw: Record<string, unknown>;
}

/** GET /analytics/attendance/absentees. `consecutive` is the threshold applied (query or setting). */
export interface AbsenteesReport {
  consecutive: number;
  meetings: string[];
  members: (MemberBasic & { lastAttended: string | null })[];
}

/** GET /audit-logs row. `actor` is the member name behind the login, when there is one. */
export interface AuditLogRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  createdAt: string;
  actorUserId: string | null;
  actor: { name: string; memberId: string | null } | null;
}

// ---------- breakfast (M3) ----------
export interface TicketTypeRow {
  id: string;
  name: string;
  priceMinor: number;
  active: boolean;
}

export interface BreakfastEventRow {
  id: string;
  meeting: {
    id: string;
    meetingDate: string;
    theme: string | null;
    speakerName: string | null;
    venue: string | null;
  };
  salesCloseAt: string | null;
  notes: string | null;
  ticketTypes: TicketTypeRow[];
  counts: { tickets: number; paid: number; notPaid: number; cancelled: number };
  totals: { dueMinor: number; paidMinor: number; verifiedMinor: number };
}

export interface TicketRow {
  id: string;
  eventId: string;
  member: {
    id: string;
    memberNumber: string;
    firstName: string;
    lastName: string;
    phone: string | null;
  };
  ticketType: { id: string; name: string };
  amountDueMinor: number;
  amountPaidMinor: number;
  amountVerifiedMinor: number;
  /** Still owed under the chapter's verification rule. */
  outstandingMinor: number;
  status: TicketStatus;
  cancelReason: string | null;
  createdAt: string;
  payments?: PaymentRow[];
}

// ---------- follow-ups (M3) ----------
export interface FollowUpPerson {
  id: string;
  memberNumber: string;
  firstName: string;
  lastName: string;
  phone: string | null;
}

export interface FollowUpRow {
  id: string;
  unit: { id: string; name: string };
  member: FollowUpPerson;
  assignee: { id: string; firstName: string; lastName: string } | null;
  reason: FollowUpReason;
  relatedId: string | null;
  details: string | null;
  dueDate: string;
  status: FollowUpStatus;
  overdue: boolean;
  /** Present only for the assignee and managers of the unit; otherwise omitted. */
  outcomeNote?: string | null;
  /** Whether the actor may read the note (so the UI can say it is hidden, not empty). */
  canReadOutcome: boolean;
  completedAt: string | null;
  createdAt: string;
}

export interface FollowUpSuggestion {
  reason: FollowUpReason;
  member: FollowUpPerson;
  relatedId: string | null;
  /** Human summary, e.g. "Annual dues 2026: GH₵ 120.00 outstanding". */
  summary: string;
}

/** People a follow-up of a unit can be assigned to. */
export interface FollowUpAssignee {
  memberId: string;
  firstName: string;
  lastName: string;
  unitName: string;
}

// ---------- tasks (M4) ----------
export interface TaskPersonRef {
  id: string;
  firstName: string;
  lastName: string;
}

export interface TaskRow {
  id: string;
  unit: { id: string; name: string };
  title: string;
  description: string | null;
  priority: TaskPriority;
  dueDate: string | null;
  status: TaskStatus;
  overdue: boolean;
  assignees: TaskPersonRef[];
  /** The actor manages the task's unit (may edit, assign, review, close). */
  canManage: boolean;
  createdAt: string;
  completedAt: string | null;
}

export interface TaskUpdateRow {
  id: string;
  kind: 'comment' | 'status_change';
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  body: string | null;
  author: string;
  createdAt: string;
}

export interface TaskSummaryRow {
  unit: { id: string; name: string; depth: number };
  counts: Record<TaskStatus, number>;
  overdue: number;
}

// ---------- finance (M5) ----------
export interface FinanceCategoryRow {
  id: string;
  name: string;
  direction: FinanceDirection;
  active: boolean;
}

export interface FinanceEntryRow {
  id: string;
  direction: FinanceDirection;
  category: { id: string; name: string };
  amountMinor: number;
  currency: string;
  entryDate: string;
  description: string;
  reference: string | null;
  hasAttachment: boolean;
  recordedBy: string;
  recordedByUserId: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** This entry replaces (corrects) that one. */
  correctsEntryId: string | null;
  /** The entry that replaced this one, when it was corrected. */
  correctedByEntryId: string | null;
  createdAt: string;
}

/** Ledger totals over non-void entries. Never a bank balance (DL-046). */
export interface FinanceTotals {
  incomeMinor: number;
  expenseMinor: number;
  netMinor: number;
}

export interface FinanceSummary {
  from: string;
  to: string;
  groupBy: 'month' | 'category';
  rows: (FinanceTotals & { key: string; label: string; direction?: FinanceDirection })[];
  totals: FinanceTotals;
  /** Dues and ticket payments recorded in the period, for reconciliation (DL-044). */
  receipts: { duesMinor: number; ticketsMinor: number };
  note: string;
}

// ---------- dashboards (M5) ----------
/**
 * Each dashboard is one API call. A widget is present only when the caller holds the permission
 * guarding its data, so a missing key means "not yours to see", never "zero".
 */
export interface MembersWidget {
  byStatus: Record<MemberStatus, number>;
  joinedThisMonth: number;
}

/** Dues obligations whose period has started (future periods are not yet owed). */
export interface DuesWidget {
  dueMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  outstandingCount: number;
  pendingVerificationCount: number;
  waivedCount: number;
  /** Dues payments recorded this calendar month (chapter time zone), voided ones excluded. */
  collectedThisMonthMinor: number;
}

export interface AttendanceWidget {
  lastMonday: TrendPoint | null;
  previousMonday: TrendPoint | null;
  activeMembers: number;
  trend: TrendPoint[];
  /** The first few absentees, with the full count, for a call list. */
  absentees: { consecutive: number; count: number; members: AbsenteesReport['members'] };
}

export interface BreakfastWidget {
  next: {
    meetingId: string;
    date: string;
    theme: string | null;
    registered: number;
    paid: number;
    dueMinor: number;
    paidMinor: number;
  } | null;
  /** Unpaid or part-paid tickets for breakfasts today or later. */
  outstandingMinor: number;
  outstandingCount: number;
}

export interface FollowUpsWidget {
  open: Record<FollowUpStatus, number>;
  overdue: number;
  closedThisMonth: number;
}

export interface TasksWidget {
  byStatus: Record<TaskStatus, number>;
  overdue: number;
  completedThisMonth: number;
}

export interface FinanceWidget {
  monthToDate: FinanceTotals;
  yearToDate: FinanceTotals;
  unverifiedCount: number;
  receiptsThisMonth: { duesMinor: number; ticketsMinor: number };
  note: string;
}

export interface DashboardBase {
  asOf: string;
  currency: string;
}

export interface ExecutiveDashboard extends DashboardBase {
  members?: MembersWidget;
  dues?: DuesWidget;
  attendance?: AttendanceWidget;
  breakfast?: BreakfastWidget;
  followUps?: FollowUpsWidget;
  tasks?: TasksWidget;
  finance?: FinanceWidget;
}

export interface MembershipDashboard extends DashboardBase {
  members: MembersWidget;
  attendance?: AttendanceWidget;
  dues?: DuesWidget;
  followUps?: FollowUpsWidget;
}

export interface FinanceDashboard extends DashboardBase {
  finance: FinanceWidget;
  /** Year to date, by category. */
  byCategory: FinanceSummary['rows'];
  /** The last 12 months, oldest first. */
  byMonth: FinanceSummary['rows'];
  dues?: DuesWidget;
  breakfast?: BreakfastWidget;
}

// ---------- announcements (M5) ----------
export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  status: AnnouncementStatus;
  publishAt: string | null;
  /** Published with a publish time still ahead: not yet visible to members. */
  scheduled: boolean;
  archivedAt: string | null;
  author: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MemberDashboard extends DashboardBase {
  member: { id: string; firstName: string; memberNumber: string; status: MemberStatus } | null;
  dues: { outstandingMinor: number; outstandingCount: number } | null;
  attendance: { mondaysHeld: number; attended: number } | null;
  upcoming: { meetingId: string; date: string; type: MeetingType; theme: string | null }[];
  tickets: {
    meetingId: string;
    date: string;
    status: TicketStatus;
    dueMinor: number;
    paidMinor: number;
  }[];
  tasks: { open: number; overdue: number };
  followUps: { open: number; overdue: number };
  /** The latest announcements the caller may read. */
  announcements: AnnouncementRow[];
}
