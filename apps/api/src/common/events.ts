/**
 * Domain events emitted on the in-process bus AFTER the transaction commits. Future modules
 * (notifications, AI, leaderboards) subscribe with @OnEvent(...) instead of changing core code.
 */
export const EVENTS = {
  memberCreated: 'member.created',
  memberUpdated: 'member.updated',
  memberErased: 'member.erased',
  memberStatusChanged: 'member.status_changed',
  attendanceRecorded: 'attendance.recorded',
  paymentRecorded: 'payment.recorded',
  paymentVerified: 'payment.verified',
  paymentVoided: 'payment.voided',
  roleAssigned: 'role.assigned',
  importCommitted: 'import.committed',
  followUpAssigned: 'follow_up.assigned',
  followUpClosed: 'follow_up.closed',
  taskAssigned: 'task.assigned',
  taskCompleted: 'task.completed',
  financeEntryRecorded: 'finance_entry.recorded',
  announcementPublished: 'announcement.published',
} as const;

export interface DomainEvent {
  tenantId: string;
  actorUserId: string;
  entityId: string;
  [k: string]: unknown;
}
