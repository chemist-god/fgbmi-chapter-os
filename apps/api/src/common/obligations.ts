import type { Tx } from '../prisma/tenant-scope';

/**
 * Recompute every cached status in a chapter after `payments.require_verification` changes.
 * Mirrors deriveSubscriptionStatus (tested against it); runs in the caller's transaction.
 */
export async function recomputeAllSubscriptionStatuses(
  tx: Tx,
  tenantId: string,
  requireVerification: boolean,
): Promise<number> {
  return tx.$executeRaw`
    UPDATE member_subscriptions SET status = (
      CASE
        WHEN (CASE WHEN ${requireVerification} THEN amount_verified_minor ELSE amount_paid_minor END)
             >= amount_due_minor THEN 'paid'
        WHEN (CASE WHEN ${requireVerification} THEN amount_verified_minor ELSE amount_paid_minor END)
             > 0 THEN 'partial'
        WHEN amount_paid_minor > 0 THEN 'pending_verification'
        ELSE 'unpaid'
      END)::"SubscriptionStatus",
      updated_at = now()
    WHERE tenant_id = ${tenantId}::uuid AND status <> 'waived'`;
}

/** Same as above for breakfast tickets; `cancelled` stays cancelled (deriveTicketStatus). */
export async function recomputeAllTicketStatuses(
  tx: Tx,
  tenantId: string,
  requireVerification: boolean,
): Promise<number> {
  return tx.$executeRaw`
    UPDATE breakfast_tickets SET status = (
      CASE
        WHEN (CASE WHEN ${requireVerification} THEN amount_verified_minor ELSE amount_paid_minor END)
             >= amount_due_minor THEN 'paid'
        WHEN (CASE WHEN ${requireVerification} THEN amount_verified_minor ELSE amount_paid_minor END)
             > 0 THEN 'partial'
        WHEN amount_paid_minor > 0 THEN 'pending_verification'
        ELSE 'unpaid'
      END)::"TicketStatus",
      updated_at = now()
    WHERE tenant_id = ${tenantId}::uuid AND status <> 'cancelled'`;
}
