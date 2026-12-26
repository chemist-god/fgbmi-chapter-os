-- CreateEnum
CREATE TYPE "FinanceDirection" AS ENUM ('income', 'expense');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'finance_attachment';

-- CreateTable
CREATE TABLE "finance_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "direction" "FinanceDirection" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "finance_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_entries" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "direction" "FinanceDirection" NOT NULL,
    "category_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "entry_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "attachment_file_id" UUID,
    "recorded_by" UUID NOT NULL,
    "idempotency_key" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "verified_by" UUID,
    "corrects_entry_id" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "finance_categories_tenant_id_direction_name_key" ON "finance_categories"("tenant_id", "direction", "name");

-- CreateIndex
CREATE UNIQUE INDEX "finance_categories_id_direction_key" ON "finance_categories"("id", "direction");

-- CreateIndex
CREATE UNIQUE INDEX "finance_entries_attachment_file_id_key" ON "finance_entries"("attachment_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_entries_corrects_entry_id_key" ON "finance_entries"("corrects_entry_id");

-- CreateIndex
CREATE INDEX "finance_entries_tenant_id_entry_date_idx" ON "finance_entries"("tenant_id", "entry_date");

-- CreateIndex
CREATE INDEX "finance_entries_tenant_id_category_id_idx" ON "finance_entries"("tenant_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_entries_tenant_id_idempotency_key_key" ON "finance_entries"("tenant_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_category_id_direction_fkey" FOREIGN KEY ("category_id", "direction") REFERENCES "finance_categories"("id", "direction") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_attachment_file_id_fkey" FOREIGN KEY ("attachment_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_entries" ADD CONSTRAINT "finance_entries_corrects_entry_id_fkey" FOREIGN KEY ("corrects_entry_id") REFERENCES "finance_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Integrity (DL-045, DL-072)
ALTER TABLE "finance_entries"
  ADD CONSTRAINT "finance_entries_amount_positive" CHECK ("amount_minor" > 0),
  ADD CONSTRAINT "finance_entries_verified_pair" CHECK (("verified_at" IS NULL) = ("verified_by" IS NULL)),
  ADD CONSTRAINT "finance_entries_void_triple" CHECK (
    ("voided_at" IS NULL) = ("voided_by" IS NULL) AND ("voided_at" IS NULL) = ("void_reason" IS NULL)
  ),
  ADD CONSTRAINT "finance_entries_no_self_verification" CHECK ("verified_by" IS NULL OR "verified_by" <> "recorded_by"),
  ADD CONSTRAINT "finance_entries_not_own_correction" CHECK ("corrects_entry_id" IS NULL OR "corrects_entry_id" <> "id");

-- Append-only ledger: no deletes; only verification, void and attachment may be set, once each.
CREATE FUNCTION forbid_finance_entry_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'finance_entries is append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.corrects_entry_id IS DISTINCT FROM OLD.corrects_entry_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.verified_at IS NOT NULL AND (NEW.verified_at IS DISTINCT FROM OLD.verified_at OR NEW.verified_by IS DISTINCT FROM OLD.verified_by))
     OR (OLD.voided_at IS NOT NULL AND (NEW.voided_at IS DISTINCT FROM OLD.voided_at OR NEW.voided_by IS DISTINCT FROM OLD.voided_by OR NEW.void_reason IS DISTINCT FROM OLD.void_reason))
     OR (OLD.attachment_file_id IS NOT NULL AND NEW.attachment_file_id IS DISTINCT FROM OLD.attachment_file_id)
     OR (OLD.voided_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at)
  THEN
    RAISE EXCEPTION 'finance_entries is append-only: correct an entry instead of editing it'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER finance_entries_append_only
  BEFORE UPDATE OR DELETE ON "finance_entries"
  FOR EACH ROW EXECUTE FUNCTION forbid_finance_entry_mutation();
