/**
 * Zod schemas: the single source of validation for the web forms and the API (via ZodBody/ZodQuery).
 */
import { z } from 'zod';
import {
  ATTENDANCE_METHODS,
  FOLLOW_UP_REASONS,
  FOLLOW_UP_RELATED_REASONS,
  FOLLOW_UP_STATUSES,
  FINANCE_DIRECTIONS,
  TASK_PRIORITIES,
  TASK_STATUSES,
  ANNOUNCEMENT_AUDIENCES,
  ANNOUNCEMENT_STATUSES,
  CARD_STATUSES,
  GENDERS,
  INITIAL_MEMBER_STATUSES,
  INVITATION_PURPOSES,
  MEETING_STATUSES,
  MEETING_TYPES,
  MEMBER_STATUSES,
  PAYMENT_METHODS,
  TENANT_LEVELS,
  SUBSCRIPTION_PERIODS,
  SUBSCRIPTION_STATUSES,
  TICKET_STATUSES,
} from './enums';
import { ROLE_KEYS, RoleKey } from './permissions';

// ---------- common ----------
export const isoDate = z.iso.date();
export const uuid = z.uuid();
const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v));

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type PaginationQuery = z.infer<typeof paginationQuery>;

export interface Paginated<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number };
}

export const idempotencyKey = z.string().min(8).max(100);

// ---------- auth ----------
export const loginSchema = z.object({
  identifier: z.string().trim().min(3, 'Enter your phone number or email').max(200),
  password: z.string().min(1, 'Enter your password').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const createInvitationSchema = z.object({
  memberId: uuid,
  purpose: z.enum(INVITATION_PURPOSES).default('invite'),
});
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const acceptInvitationSchema = z.object({
  password: z.string().min(8, 'Use at least 8 characters').max(200),
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

// ---------- members ----------
export const memberCreateSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  middleName: optionalText(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  gender: z.enum(GENDERS).optional().nullable(),
  dob: isoDate.optional().nullable(),
  phone: optionalText(30),
  email: z
    .union([z.email('Invalid email'), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v)),
  profession: optionalText(150),
  professionalCategory: optionalText(100),
  employer: optionalText(150),
  residentialAddress: optionalText(300),
  joinDate: isoDate.optional().nullable(),
  /** Only a starting status; later changes go through memberStatusChangeSchema. */
  status: z.enum(INITIAL_MEMBER_STATUSES).default('active'),
  memberNumber: optionalText(30),
  customFields: z.record(z.string(), z.unknown()).optional(),
});
export type MemberCreateInput = z.input<typeof memberCreateSchema>;

/** Edits never change status: that needs a reason and a valid transition. */
export const memberUpdateSchema = memberCreateSchema.omit({ status: true }).partial().strict();
export type MemberUpdateInput = z.input<typeof memberUpdateSchema>;

export const memberStatusChangeSchema = z.object({
  status: z.enum(MEMBER_STATUSES),
  reason: z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(500),
  effectiveDate: isoDate.optional(),
});
export type MemberStatusChangeInput = z.input<typeof memberStatusChangeSchema>;

export const memberListQuery = paginationQuery.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(MEMBER_STATUSES).optional(),
});
export type MemberListQuery = z.infer<typeof memberListQuery>;

/** Fields a members import can map spreadsheet columns onto. */
export const MEMBER_IMPORT_FIELDS = [
  'memberNumber',
  'fullName',
  'firstName',
  'middleName',
  'lastName',
  'gender',
  'dob',
  'phone',
  'email',
  'profession',
  'professionalCategory',
  'employer',
  'residentialAddress',
  'joinDate',
  'status',
] as const;
export type MemberImportField = (typeof MEMBER_IMPORT_FIELDS)[number];

export const importMappingSchema = z.object({
  mapping: z.partialRecord(z.enum(MEMBER_IMPORT_FIELDS), z.string().nullable()),
});
export type ImportMappingInput = z.infer<typeof importMappingSchema>;

export const importCommitSchema = z.object({
  /** Row numbers flagged as possible duplicates that the user still wants imported. */
  includeDuplicateRows: z.array(z.number().int().min(1)).default([]),
});
export type ImportCommitInput = z.input<typeof importCommitSchema>;

// ---------- units & roles ----------
export const unitCreateSchema = z.object({
  parentId: uuid,
  name: z.string().trim().min(2).max(100),
});
export type UnitCreateInput = z.infer<typeof unitCreateSchema>;

export const unitUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  leadMemberId: uuid.nullable().optional(),
});
export type UnitUpdateInput = z.infer<typeof unitUpdateSchema>;

export const assignmentCreateSchema = z.object({
  memberId: uuid,
  roleKey: z.enum(ROLE_KEYS as [RoleKey, ...RoleKey[]]),
  startDate: isoDate.optional(),
});
export type AssignmentCreateInput = z.infer<typeof assignmentCreateSchema>;

export const assignmentEndSchema = z.object({ endDate: isoDate });
export type AssignmentEndInput = z.infer<typeof assignmentEndSchema>;

// ---------- cards ----------
export const cardActionSchema = z.object({
  action: z.enum(['issue', 'mark_lost', 'revoke']),
});
export type CardActionInput = z.infer<typeof cardActionSchema>;

/** Replace a pending or issued card. Lost cards are marked lost; damaged ones revoked (DL-038). */
export const cardReplaceSchema = z.object({
  reason: z.enum(['lost', 'damaged']),
});
export type CardReplaceInput = z.infer<typeof cardReplaceSchema>;

/** Record that these cards went to the printer (a reprint counts again). */
export const cardPrintLogSchema = z.object({
  cardIds: z.array(uuid).min(1).max(500),
});
export type CardPrintLogInput = z.infer<typeof cardPrintLogSchema>;

export const cardListQuery = paginationQuery.extend({
  search: z.string().trim().max(100).optional(),
  status: z.enum(CARD_STATUSES).optional(),
  printed: z.enum(['yes', 'no']).optional(),
});
export type CardListQuery = z.infer<typeof cardListQuery>;

export const cardExportQuery = z.object({
  status: z.enum(['pending', 'issued', 'all']).default('pending'),
  printed: z.enum(['yes', 'no']).optional(),
});
export type CardExportQuery = z.infer<typeof cardExportQuery>;

// ---------- subscriptions ----------
export const planCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  amountMinor: z.number().int('Amount must be in pesewas').min(0),
  currency: z.string().length(3).default('GHS'),
  period: z.enum(SUBSCRIPTION_PERIODS),
  active: z.boolean().default(true),
});
export type PlanCreateInput = z.input<typeof planCreateSchema>;

export const planUpdateSchema = planCreateSchema.partial();
export type PlanUpdateInput = z.input<typeof planUpdateSchema>;

export const generateDuesSchema = z.object({ periodStart: isoDate });
export type GenerateDuesInput = z.infer<typeof generateDuesSchema>;

export const paymentCreateSchema = z.object({
  amountMinor: z.number().int().positive(),
  method: z.enum(PAYMENT_METHODS),
  reference: optionalText(100),
  paidAt: z.iso.datetime({ offset: true }).optional(),
  idempotencyKey: idempotencyKey.optional(),
});
export type PaymentCreateInput = z.input<typeof paymentCreateSchema>;

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type ReasonInput = z.infer<typeof reasonSchema>;

export const subscriptionListQuery = paginationQuery.extend({
  planId: uuid.optional(),
  periodStart: isoDate.optional(),
  status: z.enum(SUBSCRIPTION_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});
export type SubscriptionListQuery = z.infer<typeof subscriptionListQuery>;

// ---------- meetings ----------
// ---------- breakfast (M3) ----------
export const breakfastEventCreateSchema = z.object({
  meetingId: uuid,
  /** Price of the "Standard" ticket type created with the event (Q18). */
  standardPriceMinor: z.number().int().min(0),
  salesCloseAt: z.iso.datetime({ offset: true }).optional(),
  notes: optionalText(1000),
});
export type BreakfastEventCreateInput = z.input<typeof breakfastEventCreateSchema>;

export const breakfastEventUpdateSchema = z
  .object({
    salesCloseAt: z.iso.datetime({ offset: true }).nullable(),
    notes: optionalText(1000),
  })
  .partial()
  .strict();
export type BreakfastEventUpdateInput = z.input<typeof breakfastEventUpdateSchema>;

export const breakfastListQuery = paginationQuery.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type BreakfastListQuery = z.infer<typeof breakfastListQuery>;

export const ticketTypeCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
  priceMinor: z.number().int().min(0),
});
export type TicketTypeCreateInput = z.input<typeof ticketTypeCreateSchema>;
export const ticketTypeUpdateSchema = ticketTypeCreateSchema
  .extend({ active: z.boolean() })
  .partial()
  .strict();
export type TicketTypeUpdateInput = z.input<typeof ticketTypeUpdateSchema>;

export const registrationCreateSchema = z.object({
  memberId: uuid,
  /** Defaults to the event's only active type; required when there are several. */
  ticketTypeId: uuid.optional(),
});
export type RegistrationCreateInput = z.input<typeof registrationCreateSchema>;

export const registrationListQuery = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),
});
export type RegistrationListQuery = z.infer<typeof registrationListQuery>;

// ---------- follow-ups (M3) ----------
export const followUpCreateSchema = z
  .object({
    memberId: uuid,
    reason: z.enum(FOLLOW_UP_REASONS),
    /** The dues obligation or breakfast ticket, for those reasons. */
    relatedId: uuid.optional(),
    details: optionalText(1000),
    dueDate: isoDate,
    assigneeMemberId: uuid.optional(),
    /** Unit that owns it; defaults to the unit where the creator holds follow_ups.manage. */
    unitId: uuid.optional(),
  })
  .refine((v) => !v.relatedId || FOLLOW_UP_RELATED_REASONS.includes(v.reason), {
    message: 'Only dues and ticket follow-ups point at a record',
    path: ['relatedId'],
  });
export type FollowUpCreateInput = z.input<typeof followUpCreateSchema>;

/** Manager edits: (re)assign, move the due date, change the details. */
export const followUpUpdateSchema = z
  .object({
    assigneeMemberId: uuid,
    dueDate: isoDate,
    details: optionalText(1000),
  })
  .partial()
  .strict();
export type FollowUpUpdateInput = z.input<typeof followUpUpdateSchema>;

/** Assignee progress: status, with an outcome note to close and a new date to reschedule. */
export const followUpProgressSchema = z
  .object({
    status: z.enum(['in_progress', 'completed', 'unsuccessful', 'rescheduled']),
    outcomeNote: optionalText(2000),
    dueDate: isoDate.optional(),
  })
  .strict()
  .refine((v) => v.status !== 'rescheduled' || !!v.dueDate, {
    message: 'Give the new date',
    path: ['dueDate'],
  })
  .refine((v) => !['completed', 'unsuccessful'].includes(v.status) || !!v.outcomeNote, {
    message: 'Record what happened',
    path: ['outcomeNote'],
  });
export type FollowUpProgressInput = z.input<typeof followUpProgressSchema>;

export const followUpListQuery = paginationQuery.extend({
  view: z.enum(['mine', 'all']).default('mine'),
  status: z.enum(FOLLOW_UP_STATUSES).optional(),
  reason: z.enum(FOLLOW_UP_REASONS).optional(),
  /** `open` = not completed or unsuccessful. */
  state: z.enum(['open', 'closed', 'overdue']).optional(),
  memberId: uuid.optional(),
});
export type FollowUpListQuery = z.infer<typeof followUpListQuery>;

// ---------- tasks (M4) ----------
const taskAssigneeIds = z.array(uuid).max(20, 'At most 20 assignees');

export const taskCreateSchema = z.object({
  unitId: uuid,
  title: z.string().trim().min(3).max(200),
  description: optionalText(4000),
  priority: z.enum(TASK_PRIORITIES).default('normal'),
  dueDate: isoDate.optional(),
  assigneeMemberIds: taskAssigneeIds.default([]),
});
export type TaskCreateInput = z.input<typeof taskCreateSchema>;

export const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(200),
    description: optionalText(4000),
    priority: z.enum(TASK_PRIORITIES),
    dueDate: isoDate.nullable(),
  })
  .partial()
  .strict();
export type TaskUpdateInput = z.input<typeof taskUpdateSchema>;

export const taskAssigneesSchema = z.object({ memberIds: taskAssigneeIds });
export type TaskAssigneesInput = z.input<typeof taskAssigneesSchema>;

export const taskStatusSchema = z
  .object({ status: z.enum(TASK_STATUSES), note: optionalText(2000) })
  .strict();
export type TaskStatusInput = z.input<typeof taskStatusSchema>;

export const taskCommentSchema = z.object({ body: z.string().trim().min(1).max(2000) });
export type TaskCommentInput = z.input<typeof taskCommentSchema>;

export const taskListQuery = paginationQuery.extend({
  /** mine: assigned to me; unit: one unit (unitId); subtree: every unit I manage, or under unitId. */
  view: z.enum(['mine', 'unit', 'subtree']).default('mine'),
  unitId: uuid.optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  state: z.enum(['open', 'closed', 'overdue']).optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuery>;

export const taskSummaryQuery = z.object({ unitId: uuid.optional() });
export type TaskSummaryQuery = z.infer<typeof taskSummaryQuery>;

// ---------- finance (M5) ----------
export const financeCategoryCreateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  direction: z.enum(FINANCE_DIRECTIONS),
});
export type FinanceCategoryCreateInput = z.input<typeof financeCategoryCreateSchema>;

/** Direction never changes: entries already point at the category. */
export const financeCategoryUpdateSchema = z
  .object({ name: z.string().trim().min(2).max(80), active: z.boolean() })
  .partial()
  .strict();
export type FinanceCategoryUpdateInput = z.input<typeof financeCategoryUpdateSchema>;

const financeEntryFields = {
  categoryId: uuid,
  amountMinor: z.number().int().positive().max(1_000_000_000),
  entryDate: isoDate,
  description: z.string().trim().min(3).max(500),
  reference: optionalText(100),
};

/** Direction comes from the category. */
export const financeEntryCreateSchema = z.object({
  ...financeEntryFields,
  idempotencyKey: z.string().min(8).max(100).optional(),
});
export type FinanceEntryCreateInput = z.input<typeof financeEntryCreateSchema>;

export const financeCorrectionSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  replacement: z.object(financeEntryFields),
});
export type FinanceCorrectionInput = z.input<typeof financeCorrectionSchema>;

export const financeEntryListQuery = paginationQuery.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
  direction: z.enum(FINANCE_DIRECTIONS).optional(),
  categoryId: uuid.optional(),
  verified: z.enum(['yes', 'no']).optional(),
  /** Voided entries are hidden unless asked for. */
  voided: z.enum(['include', 'only']).optional(),
});
export type FinanceEntryListQuery = z.infer<typeof financeEntryListQuery>;

export const financeSummaryQuery = z.object({
  from: isoDate,
  to: isoDate,
  groupBy: z.enum(['month', 'category']).default('month'),
});
export type FinanceSummaryQuery = z.infer<typeof financeSummaryQuery>;

export const meetingCreateSchema = z.object({
  type: z.enum(MEETING_TYPES),
  meetingDate: isoDate,
  theme: optionalText(200),
  speakerName: optionalText(150),
  venue: optionalText(200),
  status: z.enum(MEETING_STATUSES).default('scheduled'),
});
export type MeetingCreateInput = z.input<typeof meetingCreateSchema>;

export const meetingUpdateSchema = meetingCreateSchema.partial();
export type MeetingUpdateInput = z.input<typeof meetingUpdateSchema>;

export const meetingListQuery = paginationQuery.extend({
  type: z.enum(MEETING_TYPES).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type MeetingListQuery = z.infer<typeof meetingListQuery>;

export const generateScheduleSchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { message: '`from` must be before `to`', path: ['to'] })
  .refine((v) => new Date(v.to).getTime() - new Date(v.from).getTime() <= 366 * 86_400_000, {
    message: 'Generate at most one year at a time',
    path: ['to'],
  });
export type GenerateScheduleInput = z.infer<typeof generateScheduleSchema>;

// ---------- attendance ----------
export const checkInSchema = z.object({
  memberId: uuid,
  method: z.enum(ATTENDANCE_METHODS).default('manual'),
  idempotencyKey: idempotencyKey.optional(),
  checkedInAt: z.iso.datetime({ offset: true }).optional(),
});
export type CheckInInput = z.input<typeof checkInSchema>;

export const checkInByCardSchema = z.object({
  qrToken: z.string().min(10).max(100),
  idempotencyKey: idempotencyKey.optional(),
});
export type CheckInByCardInput = z.infer<typeof checkInByCardSchema>;

export const attendanceBatchSchema = z.object({
  items: z
    .array(checkInSchema.extend({ meetingId: uuid }))
    .min(1)
    .max(200),
});
export type AttendanceBatchInput = z.input<typeof attendanceBatchSchema>;

export const trendQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  type: z.enum(MEETING_TYPES).optional(),
});
export type TrendQuery = z.infer<typeof trendQuery>;

export const absenteesQuery = z.object({
  /** Defaults to the chapter setting attendance.absentee_threshold. */
  consecutive: z.coerce.number().int().min(1).max(12).optional(),
});
export type AbsenteesQuery = z.infer<typeof absenteesQuery>;

export const heatmapQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});
export type HeatmapQuery = z.infer<typeof heatmapQuery>;

export const auditQuery = paginationQuery.extend({
  entityType: z.string().max(50).optional(),
  entityId: uuid.optional(),
  /** Exact action (`member.update`) or a prefix ending in a dot (`card.`). */
  action: z
    .string()
    .regex(/^[a-z_]+(\.[a-z_]*)?$/)
    .max(60)
    .optional(),
  actorUserId: uuid.optional(),
  /** Calendar days in the chapter's time zone, inclusive. */
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type AuditQuery = z.infer<typeof auditQuery>;

export const tenantCreateSchema = z
  .object({
    name: z.string().trim().min(3).max(150),
    slug: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{3,60}$/, 'Lowercase letters, digits and dashes'),
    level: z.enum(TENANT_LEVELS).default('chapter'),
    parentTenantId: uuid.optional().nullable(),
    memberNumberPrefix: z
      .string()
      .trim()
      .regex(/^[A-Z]{2,6}$/)
      .optional(),
    country: z.string().length(2).default('GH'),
    timezone: z.string().default('Africa/Accra'),
    currency: z.string().length(3).default('GHS'),
  })
  .refine((t) => t.level !== 'chapter' || !!t.memberNumberPrefix, {
    path: ['memberNumberPrefix'],
    message: 'A chapter needs a member-number prefix',
  });
export type TenantCreateInput = z.input<typeof tenantCreateSchema>;

// ---------- chapter settings ----------
/**
 * Chapter settings catalogue. Each setting has a schema and a default, so a chapter that never
 * changed a setting behaves exactly like the default. Add settings here, never ad hoc.
 */
// A setting is only listed once something reads it.
export const CHAPTER_SETTINGS = {
  'payments.require_verification': {
    label: 'Only verified payments count as paid',
    description:
      'When on, a dues or breakfast ticket payment counts towards "paid" only after someone other than its recorder verifies it. Until then the dues or ticket show "Pending verification".',
    schema: z.boolean(),
    default: false,
  },
  'attendance.absentee_threshold': {
    label: 'Absentee threshold (Monday meetings)',
    description: 'A member is listed as absent after missing this many Monday meetings in a row.',
    schema: z.number().int().min(1).max(12),
    default: 3,
  },
} as const;

export type ChapterSettingKey = keyof typeof CHAPTER_SETTINGS;
export type ChapterSettings = {
  [K in ChapterSettingKey]: z.infer<(typeof CHAPTER_SETTINGS)[K]['schema']>;
};
export const CHAPTER_SETTING_KEYS = Object.keys(CHAPTER_SETTINGS) as ChapterSettingKey[];

export const settingsUpdateSchema = z
  .object({
    'payments.require_verification': CHAPTER_SETTINGS['payments.require_verification'].schema,
    'attendance.absentee_threshold': CHAPTER_SETTINGS['attendance.absentee_threshold'].schema,
  })
  .partial()
  .strict();
export type SettingsUpdateInput = z.input<typeof settingsUpdateSchema>;

export function defaultChapterSettings(): ChapterSettings {
  return Object.fromEntries(
    CHAPTER_SETTING_KEYS.map((k) => [k, CHAPTER_SETTINGS[k].default]),
  ) as ChapterSettings;
}

// ---------- announcements (M5, DL-049, DL-074) ----------
const announcementFields = {
  title: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(10_000),
  audience: z.enum(ANNOUNCEMENT_AUDIENCES),
};
export const announcementCreateSchema = z
  .object({ ...announcementFields, audience: announcementFields.audience.default('all_members') })
  .strict();
export type AnnouncementCreateInput = z.input<typeof announcementCreateSchema>;

export const announcementUpdateSchema = z
  .object(announcementFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });
export type AnnouncementUpdateInput = z.input<typeof announcementUpdateSchema>;

/** Publish now, or at a later time (a scheduled notice stays hidden until then). */
export const announcementPublishSchema = z
  .object({ publishAt: z.iso.datetime({ offset: true }).optional() })
  .strict();
export type AnnouncementPublishInput = z.input<typeof announcementPublishSchema>;

export const announcementListQuery = paginationQuery.extend({
  /** `feed`: what the caller may read now. `manage`: every announcement, drafts included. */
  view: z.enum(['feed', 'manage']).default('feed'),
  status: z.enum(ANNOUNCEMENT_STATUSES).optional(),
});
export type AnnouncementListQuery = z.infer<typeof announcementListQuery>;
