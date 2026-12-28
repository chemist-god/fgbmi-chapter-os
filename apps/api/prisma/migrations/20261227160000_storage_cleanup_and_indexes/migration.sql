-- Deleted files whose bytes are still in storage are retried by the daily job (DL-081).
ALTER TABLE "files" ADD COLUMN "bytes_removed_at" TIMESTAMPTZ(3);

-- Ending every session of one login, replacing a member's open links, and receipts by period.
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
CREATE INDEX "invitations_tenant_id_member_id_idx" ON "invitations"("tenant_id", "member_id");
CREATE INDEX "subscription_payments_tenant_id_paid_at_idx" ON "subscription_payments"("tenant_id", "paid_at");
