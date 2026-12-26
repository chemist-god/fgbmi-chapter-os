-- Membership status workflow (DL-035) and new profile fields (DL-036).

-- 1. Member statuses: add pending and suspended, remove visitor (visitors become their own
--    entity later, DL-041). Any existing visitor rows become pending.
CREATE TYPE "MemberStatus_new" AS ENUM ('pending', 'active', 'inactive', 'suspended', 'transferred', 'archived');
ALTER TABLE "members" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "members" ALTER COLUMN "status" TYPE "MemberStatus_new"
  USING (CASE WHEN "status"::text = 'visitor' THEN 'pending' ELSE "status"::text END)::"MemberStatus_new";
ALTER TYPE "MemberStatus" RENAME TO "MemberStatus_old";
ALTER TYPE "MemberStatus_new" RENAME TO "MemberStatus";
DROP TYPE "MemberStatus_old";
ALTER TABLE "members" ALTER COLUMN "status" SET DEFAULT 'active';

-- 2. New optional profile fields.
ALTER TABLE "members" ADD COLUMN "professional_category" TEXT,
ADD COLUMN "residential_address" TEXT;

-- 3. Status history.
CREATE TABLE "membership_status_history" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "from_status" "MemberStatus",
    "to_status" "MemberStatus" NOT NULL,
    "effective_date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "changed_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "membership_status_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "membership_status_history_tenant_id_member_id_created_at_idx" ON "membership_status_history"("tenant_id", "member_id", "created_at");

ALTER TABLE "membership_status_history" ADD CONSTRAINT "membership_status_history_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Every existing member gets its current status as the first history row.
INSERT INTO "membership_status_history" ("id", "tenant_id", "member_id", "from_status", "to_status", "effective_date", "reason", "changed_by", "created_at")
SELECT gen_random_uuid(), m."tenant_id", m."id", NULL, m."status",
       COALESCE(m."join_date", m."created_at"::date),
       'Status at the start of status tracking', NULL, m."created_at"
FROM "members" m;

-- 5. History rows are never edited. (DELETE stays possible only through the member FK cascade,
--    used when an untouched import is reverted.)
CREATE OR REPLACE FUNCTION forbid_history_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER membership_status_history_append_only
  BEFORE UPDATE ON "membership_status_history"
  FOR EACH ROW EXECUTE FUNCTION forbid_history_update();
