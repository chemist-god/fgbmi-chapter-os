-- CreateEnum
CREATE TYPE "FollowUpSubject" AS ENUM ('member');

-- CreateEnum
CREATE TYPE "FollowUpReason" AS ENUM ('subscription', 'breakfast_ticket', 'info_verification', 'absence', 'general');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('pending', 'assigned', 'in_progress', 'completed', 'unsuccessful', 'rescheduled');

-- CreateTable
CREATE TABLE "follow_ups" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "subject_type" "FollowUpSubject" NOT NULL DEFAULT 'member',
    "member_id" UUID NOT NULL,
    "assignee_member_id" UUID,
    "reason" "FollowUpReason" NOT NULL,
    "related_id" UUID,
    "details" TEXT,
    "due_date" DATE NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'pending',
    "outcome_note" TEXT,
    "created_by" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "follow_ups_tenant_id_assignee_member_id_status_idx" ON "follow_ups"("tenant_id", "assignee_member_id", "status");

-- CreateIndex
CREATE INDEX "follow_ups_tenant_id_status_due_date_idx" ON "follow_ups"("tenant_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "follow_ups_tenant_id_member_id_idx" ON "follow_ups"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "follow_ups_tenant_id_related_id_idx" ON "follow_ups"("tenant_id", "related_id");

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "org_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_assignee_member_id_fkey" FOREIGN KEY ("assignee_member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity (DL-047): an assignee exactly when not pending; completed_at exactly when closed;
-- only dues and ticket follow-ups point at a record.
ALTER TABLE "follow_ups"
  ADD CONSTRAINT "follow_ups_assignee_unless_pending"
    CHECK (("status" = 'pending') = ("assignee_member_id" IS NULL)),
  ADD CONSTRAINT "follow_ups_completed_at_when_closed"
    CHECK (("status" IN ('completed', 'unsuccessful')) = ("completed_at" IS NOT NULL)),
  ADD CONSTRAINT "follow_ups_related_only_for_records"
    CHECK ("related_id" IS NULL OR "reason" IN ('subscription', 'breakfast_ticket'));
