-- AlterEnum
ALTER TYPE "SubscriptionStatus" ADD VALUE 'pending_verification';

-- AlterTable
ALTER TABLE "member_subscriptions" ADD COLUMN     "amount_verified_minor" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "subscription_payments" ADD COLUMN     "verified_at" TIMESTAMPTZ(3),
ADD COLUMN     "verified_by" UUID;


-- Existing payments are unverified; nothing else to backfill (amount_verified_minor = 0 is right).

-- Payments stay append-only (DL-039). Now also frozen: which obligation a payment belongs to,
-- its import, idempotency key and creation time. Verification may be set once, never changed.
CREATE OR REPLACE FUNCTION forbid_payment_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are append-only and cannot be deleted', TG_TABLE_NAME;
  END IF;
  IF NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.method IS DISTINCT FROM OLD.method
     OR NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
     OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.member_subscription_id IS DISTINCT FROM OLD.member_subscription_id
     OR NEW.import_id IS DISTINCT FROM OLD.import_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION '% rows are append-only; void and re-enter instead', TG_TABLE_NAME;
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'payment % is already voided', OLD.id;
  END IF;
  IF OLD.verified_at IS NOT NULL AND (NEW.verified_at IS DISTINCT FROM OLD.verified_at
     OR NEW.verified_by IS DISTINCT FROM OLD.verified_by) THEN
    RAISE EXCEPTION 'payment % is already verified', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Brief-2 §10: amounts can't be negative; a payment is always for something.
ALTER TABLE "subscription_payments"
  ADD CONSTRAINT "subscription_payments_amount_positive" CHECK (amount_minor > 0),
  ADD CONSTRAINT "subscription_payments_verified_pair" CHECK ((verified_at IS NULL) = (verified_by IS NULL));
ALTER TABLE "subscription_plans"
  ADD CONSTRAINT "subscription_plans_amount_nonnegative" CHECK (amount_minor >= 0);
ALTER TABLE "member_subscriptions"
  ADD CONSTRAINT "member_subscriptions_amounts_nonnegative"
    CHECK (amount_due_minor >= 0 AND amount_paid_minor >= 0 AND amount_verified_minor >= 0
           AND amount_verified_minor <= amount_paid_minor);
