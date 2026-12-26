/**
 * Who may run each report, without the filter schemas: the web's navigation needs only this, so
 * it does not pull the validation library into every page. `REPORTS` uses these values, and a
 * test keeps the two in step.
 */
import type { PermissionKey } from './permissions';

export const REPORT_PERMISSIONS = {
  'membership-register': 'members.read',
  'membership-status': 'members.read_pii',
  'subscription-payments': 'subscriptions.read',
  'outstanding-payments': 'subscriptions.read',
  'breakfast-attendees': 'breakfast.read',
  'breakfast-payments': 'breakfast.read',
  'department-membership': 'units.read',
  tasks: 'tasks.manage',
  'finance-income': 'finance.read',
  'finance-expense': 'finance.read',
  attendance: 'analytics.attendance',
} as const satisfies Record<string, PermissionKey>;

/** Permissions that open at least one report. */
export const REPORT_ACCESS: readonly PermissionKey[] = [
  ...new Set(Object.values(REPORT_PERMISSIONS)),
];
