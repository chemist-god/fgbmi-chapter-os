/**
 * Permission catalogue. Single source of truth for API guards, the seed script, the web menu and
 * the permission-matrix tests. Keys are `resource.action`.
 *
 * Scope semantics (enforced by the API policy layer):
 *  - chapter-scoped keys: holding the key on any unit grants it chapter-wide.
 *  - unit-scoped keys (UNIT_SCOPED_PERMISSIONS): only within the subtree of the unit where it is held.
 *  - self keys (SELF_PERMISSIONS): implicit for every user linked to a member; own records only.
 */
export const PERMISSIONS = {
  // Foundation
  'units.read': 'View the unit tree and unit assignments',
  'units.manage': 'Create sub-units and assign roles within own subtree',
  'roles.read': 'View role definitions',
  'roles.assign_any': 'Assign any role (Presidency), not limited to own permissions',
  'users.invite': 'Generate invitation and password-reset links',
  'audit.read': 'Read the audit log',
  'settings.manage': 'View and change chapter settings',

  // Members
  'members.read': 'Search members and view basic fields (name, number, phone, status)',
  'members.read_pii': 'View sensitive member fields (DOB, gender, email, employer, photo)',
  'members.create': 'Create members',
  'members.update': 'Edit members and view edit history',
  'members.change_status':
    'Change membership status (approve, suspend, reinstate, …) with a reason',
  'members.archive': 'Archive members',
  'members.erase': 'Anonymise a member on request',
  'members.export': 'Export a member record',
  'members.import': 'Run bulk imports',

  // Cards
  'cards.read': 'View membership card records',
  'cards.manage': 'Create, issue, mark lost or revoke cards',

  // Subscriptions
  'subscriptions.read': 'View subscription status and payments',
  'subscription_plans.manage': 'Create and edit plans, generate dues for a period',
  'subscription_payments.record': 'Record manual subscription payments',
  'subscription_payments.void': 'Void subscription payments',
  'subscription_payments.verify': 'Verify subscription payments recorded by someone else',
  'subscriptions.waive': 'Waive a subscription',

  // Breakfast (M3)
  'breakfast.read': 'View breakfast events, tickets and the not-yet-paid list',
  'breakfast.manage': 'Create breakfast events and ticket types; register and cancel tickets',
  'ticket_payments.record': 'Record breakfast ticket payments',
  'ticket_payments.void': 'Void breakfast ticket payments (corrections and refunds)',
  'ticket_payments.verify': 'Verify ticket payments recorded by someone else',

  // Follow-ups (M3, DL-047)
  'follow_ups.read': 'See every follow-up and its status, without outcome notes',
  'follow_ups.manage':
    'Create and assign follow-ups and read their outcome notes, within the unit subtree where held',
  'follow_ups.update_assigned': 'Update the status and outcome of follow-ups assigned to you',

  // Tasks (M4, DL-048)
  'tasks.manage':
    'Create, assign, review and close tasks, and see their summary, within the unit subtree where held',
  'tasks.update_assigned': 'Work on tasks assigned to you: change their status and comment',

  // Finance (M5, DL-045, DL-046, DL-064)
  'finance.read': 'See finance entries, categories and summaries',
  'finance_entries.record': 'Record income and expense entries; void your own unverified entries',
  'finance_entries.verify': 'Verify finance entries recorded by someone else',
  'finance_entries.correct': 'Correct an entry (void it and record a linked replacement)',
  'finance_categories.manage': 'Create, rename and deactivate finance categories',

  // Meetings & attendance
  'meetings.read': 'View meetings',
  'meetings.manage': 'Create meetings and generate the schedule',
  'attendance.read': 'View attendance lists',
  'attendance.record': 'Record attendance (check-in)',
  'attendance.delete': 'Remove a mistaken check-in',
  'analytics.attendance': 'View attendance analytics',

  // Announcements (M5, DL-049, Q24)
  'announcements.manage': 'Write, edit and archive announcements',
  'announcements.publish': 'Publish announcements, now or at a set time',

  // Dashboards
  'dashboard.executive': 'View the executive overview',
  'dashboard.membership': 'View the membership dashboard',
  'dashboard.finance': 'View the finance dashboard (recorded figures, never a bank balance)',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export const UNIT_SCOPED_PERMISSIONS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  'units.manage',
  'follow_ups.manage',
  'tasks.manage',
]);

export const SELF_PERMISSIONS = [
  'self.read_profile',
  'self.read_attendance',
  'self.read_subscriptions',
  'self.read_card',
] as const;
export type SelfPermission = (typeof SELF_PERMISSIONS)[number];

export type RoleKey =
  | 'president'
  | 'vice_president'
  | 'secretary'
  | 'membership_lead'
  | 'membership_officer'
  | 'finance_lead'
  | 'finance_officer'
  | 'publicity_lead'
  | 'team_lead'
  | 'unit_member';

export interface RoleDefinition {
  name: string;
  description: string;
  permissions: PermissionKey[];
}

const PRESIDENCY: PermissionKey[] = [
  'units.read',
  'units.manage',
  'roles.read',
  'roles.assign_any',
  'users.invite',
  'audit.read',
  'settings.manage',
  'members.read',
  'members.read_pii',
  'cards.read',
  'subscriptions.read',
  'breakfast.read',
  'follow_ups.read',
  'meetings.read',
  'attendance.read',
  'analytics.attendance',
  'dashboard.executive',
  'dashboard.membership',
  'tasks.manage',
  'tasks.update_assigned',
  'finance.read',
  'dashboard.finance',
];

/** Role names are an [ASSUMPTION] pending open question 7; roles are data, so renaming is cheap. */
export const SYSTEM_ROLES: Record<RoleKey, RoleDefinition> = {
  president: {
    name: 'President',
    description: 'Read-only overview of everything; manages units and roles',
    permissions: PRESIDENCY,
  },
  vice_president: {
    name: 'Vice President',
    description: 'Same access as the President',
    permissions: PRESIDENCY,
  },
  secretary: {
    name: 'Secretary',
    description: 'Reads members and attendance; manages meetings, schedule and announcements',
    permissions: [
      'units.read',
      'members.read',
      'members.read_pii',
      'cards.read',
      'breakfast.read',
      'meetings.read',
      'meetings.manage',
      'attendance.read',
      'analytics.attendance',
      'dashboard.executive',
      'tasks.update_assigned',
      'announcements.manage',
      'announcements.publish',
    ],
  },
  membership_lead: {
    name: 'Membership Lead',
    description: 'Full CRUD on members, attendance and cards; manages own subtree',
    permissions: [
      'units.read',
      'units.manage',
      'roles.read',
      'users.invite',
      'members.read',
      'members.read_pii',
      'members.create',
      'members.update',
      'members.change_status',
      'members.archive',
      'members.erase',
      'members.export',
      'members.import',
      'cards.read',
      'cards.manage',
      'subscriptions.read',
      'breakfast.read',
      'meetings.read',
      'meetings.manage',
      'attendance.read',
      'attendance.record',
      'attendance.delete',
      'analytics.attendance',
      'follow_ups.read',
      'follow_ups.manage',
      'follow_ups.update_assigned',
      'dashboard.membership',
      'tasks.manage',
      'tasks.update_assigned',
    ],
  },
  membership_officer: {
    name: 'Membership Officer',
    description: 'Records attendance and searches members',
    permissions: [
      'units.read',
      'members.read',
      'cards.read',
      'breakfast.read',
      'meetings.read',
      'attendance.read',
      'attendance.record',
      'follow_ups.update_assigned',
      'tasks.update_assigned',
    ],
  },
  finance_lead: {
    name: 'Finance Lead',
    description: 'Full control of subscriptions and payments; manages own subtree',
    permissions: [
      'units.read',
      'units.manage',
      'roles.read',
      'users.invite',
      'members.read',
      'subscriptions.read',
      'subscription_plans.manage',
      'subscription_payments.record',
      'subscription_payments.void',
      'subscription_payments.verify',
      'subscriptions.waive',
      'breakfast.read',
      'breakfast.manage',
      'ticket_payments.record',
      'ticket_payments.void',
      'ticket_payments.verify',
      'meetings.read',
      'tasks.manage',
      'tasks.update_assigned',
      'finance.read',
      'finance_entries.record',
      'finance_entries.verify',
      'finance_entries.correct',
      'finance_categories.manage',
      'dashboard.finance',
    ],
  },
  finance_officer: {
    name: 'Finance Officer',
    description: 'Records subscription payments',
    permissions: [
      'units.read',
      'members.read',
      'subscriptions.read',
      'subscription_payments.record',
      'breakfast.read',
      'ticket_payments.record',
      'meetings.read',
      'tasks.update_assigned',
      'finance.read',
      'finance_entries.record',
      'dashboard.finance',
    ],
  },
  publicity_lead: {
    name: 'Publicity Lead',
    description: 'Views meetings; manages own subtree',
    permissions: [
      'units.read',
      'units.manage',
      'roles.read',
      'meetings.read',
      'tasks.manage',
      'tasks.update_assigned',
    ],
  },
  team_lead: {
    name: 'Team Lead',
    description:
      'Leads a department or sub-team: manages its subtree, assigns tasks and follow-ups inside it',
    permissions: [
      'units.read',
      'units.manage',
      'roles.read',
      'members.read',
      'meetings.read',
      'tasks.manage',
      'tasks.update_assigned',
      'follow_ups.manage',
      'follow_ups.update_assigned',
    ],
  },
  unit_member: {
    name: 'Unit Member',
    description: 'Member of a team; sees own unit',
    permissions: ['units.read', 'meetings.read', 'tasks.update_assigned'],
  },
};

export const ROLE_KEYS = Object.keys(SYSTEM_ROLES) as RoleKey[];
