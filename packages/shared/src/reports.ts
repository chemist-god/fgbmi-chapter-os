/**
 * Report catalogue (DL-023, Brief-2 Module 14). Each report declares who may run it, which
 * filters it accepts and the columns it returns. The API runs them; the web builds its form from
 * the same definitions. Columns marked `pii` are dropped for anyone without members.read_pii.
 */
import { z } from 'zod';
import {
  MEETING_TYPES,
  MEMBER_STATUSES,
  PAYMENT_METHODS,
  TASK_PRIORITIES,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
} from './enums';
import type { PermissionKey } from './permissions';
import { REPORT_PERMISSIONS } from './report-access';

const isoDate = z.iso.date();
const uuid = z.uuid();

export const REPORT_FORMATS = ['json', 'csv', 'xlsx'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type ReportColumnType = 'text' | 'date' | 'datetime' | 'money' | 'number';
export interface ReportColumn {
  key: string;
  header: string;
  type: ReportColumnType;
  /** Personal data: shown only with members.read_pii. */
  pii?: boolean;
}

/** How the web renders a filter. `options` for selects; `source` for selects filled from data. */
export interface ReportFilterField {
  key: string;
  label: string;
  type: 'date' | 'select';
  options?: readonly { value: string; label: string }[];
  source?: 'plans' | 'units' | 'income-categories' | 'expense-categories';
}

const opts = <T extends string>(values: readonly T[], label = (v: T) => v.replace(/_/g, ' ')) =>
  values.map((v) => ({ value: v, label: label(v) }));

const range = {
  from: isoDate.optional(),
  to: isoDate.optional(),
};
const yesNo = (yes: string, no: string) => [
  { value: 'yes', label: yes },
  { value: 'no', label: no },
];

/** Income and expense reports share everything but the direction (DL-044: recorded, not banked). */
const ledgerReport = (direction: 'income' | 'expense') =>
  ({
    title: direction === 'income' ? 'Recorded income' : 'Recorded expenses',
    description: `${direction === 'income' ? 'Income' : 'Expense'} entries in the chapter ledger, with verification, voids and corrections. Recorded figures, not the bank balance.`,
    permission: REPORT_PERMISSIONS[`finance-${direction}`],
    filters: z
      .object({
        ...range,
        categoryId: uuid.optional(),
        verified: z.enum(['yes', 'no']).optional(),
        voided: z.enum(['yes', 'no']).optional(),
      })
      .strict(),
    filterFields: [
      ...rangeFields('Entry date'),
      { key: 'categoryId', label: 'Category', type: 'select', source: `${direction}-categories` },
      {
        key: 'verified',
        label: 'Verified',
        type: 'select',
        options: yesNo('Verified', 'Not verified'),
      },
      {
        key: 'voided',
        label: 'Voided',
        type: 'select',
        options: yesNo('Voided only', 'Not voided'),
      },
    ],
    columns: [
      { key: 'entryDate', header: 'Entry date', type: 'date' },
      { key: 'category', header: 'Category', type: 'text' },
      { key: 'amount', header: 'Amount', type: 'money' },
      { key: 'description', header: 'Description', type: 'text' },
      { key: 'reference', header: 'Reference', type: 'text' },
      { key: 'receipt', header: 'Receipt attached', type: 'text' },
      { key: 'recordedBy', header: 'Recorded by', type: 'text' },
      { key: 'recordedAt', header: 'Recorded at', type: 'datetime' },
      { key: 'verifiedAt', header: 'Verified at', type: 'datetime' },
      { key: 'verifiedBy', header: 'Verified by', type: 'text' },
      { key: 'voidedAt', header: 'Voided at', type: 'datetime' },
      { key: 'voidReason', header: 'Void reason', type: 'text' },
      { key: 'correctionOf', header: 'Corrects entry dated', type: 'date' },
    ],
  }) as const;

const rangeFields = (what: string): ReportFilterField[] => [
  { key: 'from', label: `${what} from`, type: 'date' },
  { key: 'to', label: `${what} to`, type: 'date' },
];

export const REPORTS = {
  'membership-register': {
    title: 'Membership register',
    description: 'Every member with contact and profile details.',
    permission: REPORT_PERMISSIONS['membership-register'],
    filters: z.object({ status: z.enum(MEMBER_STATUSES).optional(), ...range }).strict(),
    filterFields: [
      { key: 'status', label: 'Status', type: 'select', options: opts(MEMBER_STATUSES) },
      ...rangeFields('Joined'),
    ],
    columns: [
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'firstName', header: 'First name', type: 'text' },
      { key: 'middleName', header: 'Middle name', type: 'text' },
      { key: 'lastName', header: 'Last name', type: 'text' },
      { key: 'status', header: 'Status', type: 'text' },
      { key: 'phone', header: 'Phone', type: 'text' },
      { key: 'email', header: 'Email', type: 'text', pii: true },
      { key: 'gender', header: 'Gender', type: 'text', pii: true },
      { key: 'dob', header: 'Date of birth', type: 'date', pii: true },
      { key: 'profession', header: 'Profession', type: 'text' },
      { key: 'professionalCategory', header: 'Professional category', type: 'text' },
      { key: 'employer', header: 'Employer', type: 'text', pii: true },
      { key: 'residentialAddress', header: 'Residential address', type: 'text', pii: true },
      { key: 'joinDate', header: 'Join date', type: 'date' },
    ],
  },
  'membership-status': {
    title: 'Membership status changes',
    description: 'Approvals, suspensions, transfers and archiving, with reasons.',
    permission: REPORT_PERMISSIONS['membership-status'],
    filters: z.object({ status: z.enum(MEMBER_STATUSES).optional(), ...range }).strict(),
    filterFields: [
      { key: 'status', label: 'New status', type: 'select', options: opts(MEMBER_STATUSES) },
      ...rangeFields('Effective'),
    ],
    columns: [
      { key: 'effectiveDate', header: 'Effective date', type: 'date' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'fromStatus', header: 'From', type: 'text' },
      { key: 'toStatus', header: 'To', type: 'text' },
      { key: 'reason', header: 'Reason', type: 'text' },
      { key: 'changedBy', header: 'Changed by', type: 'text' },
    ],
  },
  'subscription-payments': {
    title: 'Subscription payments',
    description: 'Dues payments recorded, with verification and voids.',
    permission: REPORT_PERMISSIONS['subscription-payments'],
    filters: z
      .object({
        ...range,
        method: z.enum(PAYMENT_METHODS).optional(),
        verified: z.enum(['yes', 'no']).optional(),
        voided: z.enum(['yes', 'no']).optional(),
        planId: uuid.optional(),
      })
      .strict(),
    filterFields: [
      ...rangeFields('Paid'),
      { key: 'method', label: 'Method', type: 'select', options: opts(PAYMENT_METHODS) },
      {
        key: 'verified',
        label: 'Verified',
        type: 'select',
        options: [
          { value: 'yes', label: 'Verified' },
          { value: 'no', label: 'Not verified' },
        ],
      },
      {
        key: 'voided',
        label: 'Voided',
        type: 'select',
        options: [
          { value: 'no', label: 'Not voided' },
          { value: 'yes', label: 'Voided only' },
        ],
      },
      { key: 'planId', label: 'Plan', type: 'select', source: 'plans' },
    ],
    columns: [
      { key: 'paidAt', header: 'Paid at', type: 'datetime' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'plan', header: 'Plan', type: 'text' },
      { key: 'periodStart', header: 'Period start', type: 'date' },
      { key: 'amount', header: 'Amount', type: 'money' },
      { key: 'method', header: 'Method', type: 'text' },
      { key: 'reference', header: 'Reference', type: 'text' },
      { key: 'recordedBy', header: 'Recorded by', type: 'text' },
      { key: 'verifiedAt', header: 'Verified at', type: 'datetime' },
      { key: 'verifiedBy', header: 'Verified by', type: 'text' },
      { key: 'voidedAt', header: 'Voided at', type: 'datetime' },
      { key: 'voidReason', header: 'Void reason', type: 'text' },
    ],
  },
  'outstanding-payments': {
    title: 'Outstanding dues',
    description: 'Dues not yet fully paid (or not yet verified), with the amount still owed.',
    permission: REPORT_PERMISSIONS['outstanding-payments'],
    filters: z
      .object({
        planId: uuid.optional(),
        periodStart: isoDate.optional(),
        status: z.enum(['unpaid', 'partial', 'pending_verification']).optional(),
      })
      .strict(),
    filterFields: [
      { key: 'planId', label: 'Plan', type: 'select', source: 'plans' },
      { key: 'periodStart', label: 'Period starting', type: 'date' },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: [
          { value: 'unpaid', label: 'Outstanding' },
          { value: 'partial', label: 'Partially paid' },
          { value: 'pending_verification', label: 'Pending verification' },
        ],
      },
    ],
    columns: [
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'phone', header: 'Phone', type: 'text' },
      { key: 'plan', header: 'Plan', type: 'text' },
      { key: 'periodStart', header: 'Period start', type: 'date' },
      { key: 'due', header: 'Due', type: 'money' },
      { key: 'paid', header: 'Recorded', type: 'money' },
      { key: 'verified', header: 'Verified', type: 'money' },
      { key: 'outstanding', header: 'Outstanding', type: 'money' },
      { key: 'status', header: 'Status', type: 'text' },
    ],
  },
  'breakfast-attendees': {
    title: 'Breakfast attendees',
    description:
      'Tickets per breakfast with what is still owed, and whether the member was checked in.',
    permission: REPORT_PERMISSIONS['breakfast-attendees'],
    filters: z.object({ ...range, status: z.enum(TICKET_STATUSES).optional() }).strict(),
    filterFields: [
      ...rangeFields('Breakfast'),
      {
        key: 'status',
        label: 'Ticket status',
        type: 'select',
        options: opts(TICKET_STATUSES, (v) => TICKET_STATUS_LABELS[v]),
      },
    ],
    columns: [
      { key: 'meetingDate', header: 'Breakfast date', type: 'date' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'phone', header: 'Phone', type: 'text' },
      { key: 'ticketType', header: 'Ticket type', type: 'text' },
      { key: 'due', header: 'Due', type: 'money' },
      { key: 'paid', header: 'Recorded', type: 'money' },
      { key: 'verified', header: 'Verified', type: 'money' },
      { key: 'outstanding', header: 'Outstanding', type: 'money' },
      { key: 'status', header: 'Status', type: 'text' },
      { key: 'checkedIn', header: 'Checked in', type: 'text' },
    ],
  },
  'breakfast-payments': {
    title: 'Breakfast ticket payments',
    description: 'Ticket payments recorded, with verification, voids and refunds.',
    permission: REPORT_PERMISSIONS['breakfast-payments'],
    filters: z
      .object({
        ...range,
        method: z.enum(PAYMENT_METHODS).optional(),
        verified: z.enum(['yes', 'no']).optional(),
        voided: z.enum(['yes', 'no']).optional(),
      })
      .strict(),
    filterFields: [
      ...rangeFields('Paid'),
      { key: 'method', label: 'Method', type: 'select', options: opts(PAYMENT_METHODS) },
      {
        key: 'verified',
        label: 'Verified',
        type: 'select',
        options: [
          { value: 'yes', label: 'Verified' },
          { value: 'no', label: 'Not verified' },
        ],
      },
      {
        key: 'voided',
        label: 'Voided',
        type: 'select',
        options: [
          { value: 'no', label: 'Not voided' },
          { value: 'yes', label: 'Voided only' },
        ],
      },
    ],
    columns: [
      { key: 'paidAt', header: 'Paid at', type: 'datetime' },
      { key: 'meetingDate', header: 'Breakfast date', type: 'date' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'ticketType', header: 'Ticket type', type: 'text' },
      { key: 'amount', header: 'Amount', type: 'money' },
      { key: 'method', header: 'Method', type: 'text' },
      { key: 'reference', header: 'Reference', type: 'text' },
      { key: 'recordedBy', header: 'Recorded by', type: 'text' },
      { key: 'verifiedAt', header: 'Verified at', type: 'datetime' },
      { key: 'verifiedBy', header: 'Verified by', type: 'text' },
      { key: 'voidedAt', header: 'Voided at', type: 'datetime' },
      { key: 'voidReason', header: 'Void reason', type: 'text' },
    ],
  },
  'department-membership': {
    title: 'Department membership',
    description: 'Who holds which role in each department and team, current or past.',
    permission: REPORT_PERMISSIONS['department-membership'],
    filters: z
      .object({ unitId: uuid.optional(), current: z.enum(['yes', 'no']).optional() })
      .strict(),
    filterFields: [
      {
        key: 'unitId',
        label: 'Department or team (with its sub-teams)',
        type: 'select',
        source: 'units',
      },
      {
        key: 'current',
        label: 'Assignments',
        type: 'select',
        options: [
          { value: 'yes', label: 'Current only' },
          { value: 'no', label: 'Ended only' },
        ],
      },
    ],
    columns: [
      { key: 'unit', header: 'Department / team', type: 'text' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'role', header: 'Role', type: 'text' },
      { key: 'startDate', header: 'From', type: 'date' },
      { key: 'endDate', header: 'Until', type: 'date' },
    ],
  },
  tasks: {
    title: 'Tasks',
    description:
      'Tasks in the departments and teams you manage, with assignees, due dates and status.',
    permission: REPORT_PERMISSIONS['tasks'],
    filters: z
      .object({
        ...range,
        unitId: uuid.optional(),
        status: z.enum(TASK_STATUSES).optional(),
        priority: z.enum(TASK_PRIORITIES).optional(),
        overdue: z.enum(['yes']).optional(),
      })
      .strict(),
    filterFields: [
      ...rangeFields('Due'),
      {
        key: 'unitId',
        label: 'Department or team (with its sub-teams)',
        type: 'select',
        source: 'units',
      },
      {
        key: 'status',
        label: 'Status',
        type: 'select',
        options: opts(TASK_STATUSES, (v) => TASK_STATUS_LABELS[v]),
      },
      { key: 'priority', label: 'Priority', type: 'select', options: opts(TASK_PRIORITIES) },
      {
        key: 'overdue',
        label: 'Overdue',
        type: 'select',
        options: [{ value: 'yes', label: 'Overdue only' }],
      },
    ],
    columns: [
      { key: 'unit', header: 'Department / team', type: 'text' },
      { key: 'title', header: 'Task', type: 'text' },
      { key: 'priority', header: 'Priority', type: 'text' },
      { key: 'status', header: 'Status', type: 'text' },
      { key: 'dueDate', header: 'Due', type: 'date' },
      { key: 'overdue', header: 'Overdue', type: 'text' },
      { key: 'assignees', header: 'Assigned to', type: 'text' },
      { key: 'createdAt', header: 'Created at', type: 'datetime' },
      { key: 'completedAt', header: 'Completed at', type: 'datetime' },
    ],
  },
  'finance-income': ledgerReport('income'),
  'finance-expense': ledgerReport('expense'),
  attendance: {
    title: 'Attendance',
    description: 'Every check-in, by meeting.',
    permission: REPORT_PERMISSIONS['attendance'],
    filters: z.object({ ...range, type: z.enum(MEETING_TYPES).optional() }).strict(),
    filterFields: [
      ...rangeFields('Meeting'),
      { key: 'type', label: 'Meeting type', type: 'select', options: opts(MEETING_TYPES) },
    ],
    columns: [
      { key: 'meetingDate', header: 'Meeting date', type: 'date' },
      { key: 'meetingType', header: 'Meeting', type: 'text' },
      { key: 'memberNumber', header: 'Member number', type: 'text' },
      { key: 'name', header: 'Member', type: 'text' },
      { key: 'method', header: 'Check-in method', type: 'text' },
      { key: 'checkedInAt', header: 'Checked in at', type: 'datetime' },
    ],
  },
} as const satisfies Record<
  string,
  {
    title: string;
    description: string;
    permission: PermissionKey;
    filters: z.ZodObject;
    filterFields: readonly ReportFilterField[];
    columns: readonly ReportColumn[];
  }
>;

export type ReportKey = keyof typeof REPORTS;
export const REPORT_KEYS = Object.keys(REPORTS) as ReportKey[];
export type ReportFilters<K extends ReportKey> = z.infer<(typeof REPORTS)[K]['filters']>;

/** GET /reports: what the actor may run. */
export interface ReportCatalogueEntry {
  key: ReportKey;
  title: string;
  description: string;
  filterFields: ReportFilterField[];
  columns: ReportColumn[];
}

/** GET /reports/:key?format=json */
export interface ReportResult {
  key: ReportKey;
  title: string;
  generatedAt: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  /** Rows in the full report; `rows` is cut to the JSON preview limit. */
  total: number;
  truncated: boolean;
}
