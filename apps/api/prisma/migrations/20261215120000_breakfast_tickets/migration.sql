-- CreateEnum
CREATE TYPE "AttendeeType" AS ENUM ('member');

-- CreateEnum
CREATE TYPE "TicketStatus" AS ENUM ('unpaid', 'partial', 'paid', 'pending_verification', 'cancelled');

-- CreateTable
CREATE TABLE "breakfast_events" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "meeting_id" UUID NOT NULL,
    "sales_close_at" TIMESTAMPTZ(3),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "breakfast_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "breakfast_event_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_minor" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "breakfast_tickets" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "breakfast_event_id" UUID NOT NULL,
    "ticket_type_id" UUID NOT NULL,
    "attendee_type" "AttendeeType" NOT NULL DEFAULT 'member',
    "member_id" UUID NOT NULL,
    "amount_due_minor" INTEGER NOT NULL,
    "amount_paid_minor" INTEGER NOT NULL DEFAULT 0,
    "amount_verified_minor" INTEGER NOT NULL DEFAULT 0,
    "status" "TicketStatus" NOT NULL DEFAULT 'unpaid',
    "cancel_reason" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "breakfast_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_payments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "breakfast_ticket_id" UUID NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "recorded_by" UUID NOT NULL,
    "idempotency_key" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "verified_by" UUID,
    "voided_at" TIMESTAMPTZ(3),
    "voided_by" UUID,
    "void_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "breakfast_events_meeting_id_key" ON "breakfast_events"("meeting_id");

-- CreateIndex
CREATE INDEX "breakfast_events_tenant_id_idx" ON "breakfast_events"("tenant_id");

-- CreateIndex
CREATE INDEX "ticket_types_tenant_id_idx" ON "ticket_types"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_types_breakfast_event_id_name_key" ON "ticket_types"("breakfast_event_id", "name");

-- CreateIndex
CREATE INDEX "breakfast_tickets_tenant_id_breakfast_event_id_status_idx" ON "breakfast_tickets"("tenant_id", "breakfast_event_id", "status");

-- CreateIndex
CREATE INDEX "breakfast_tickets_tenant_id_member_id_idx" ON "breakfast_tickets"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "breakfast_tickets_breakfast_event_id_member_id_key" ON "breakfast_tickets"("breakfast_event_id", "member_id");

-- CreateIndex
CREATE INDEX "ticket_payments_tenant_id_breakfast_ticket_id_idx" ON "ticket_payments"("tenant_id", "breakfast_ticket_id");

-- CreateIndex
CREATE INDEX "ticket_payments_tenant_id_paid_at_idx" ON "ticket_payments"("tenant_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_payments_tenant_id_idempotency_key_key" ON "ticket_payments"("tenant_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "breakfast_events" ADD CONSTRAINT "breakfast_events_meeting_id_fkey" FOREIGN KEY ("meeting_id") REFERENCES "meetings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_types" ADD CONSTRAINT "ticket_types_breakfast_event_id_fkey" FOREIGN KEY ("breakfast_event_id") REFERENCES "breakfast_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breakfast_tickets" ADD CONSTRAINT "breakfast_tickets_breakfast_event_id_fkey" FOREIGN KEY ("breakfast_event_id") REFERENCES "breakfast_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breakfast_tickets" ADD CONSTRAINT "breakfast_tickets_ticket_type_id_fkey" FOREIGN KEY ("ticket_type_id") REFERENCES "ticket_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breakfast_tickets" ADD CONSTRAINT "breakfast_tickets_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_payments" ADD CONSTRAINT "ticket_payments_breakfast_ticket_id_fkey" FOREIGN KEY ("breakfast_ticket_id") REFERENCES "breakfast_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===== Hand-written additions =====

-- A ticket's type must belong to the ticket's own event.
CREATE UNIQUE INDEX "ticket_types_id_event_key" ON "ticket_types"("id", "breakfast_event_id");
ALTER TABLE "breakfast_tickets" ADD CONSTRAINT "breakfast_tickets_type_same_event_fkey"
  FOREIGN KEY ("ticket_type_id", "breakfast_event_id")
  REFERENCES "ticket_types"("id", "breakfast_event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A breakfast event sits on a breakfast meeting of the same chapter.
CREATE FUNCTION breakfast_event_on_breakfast_meeting() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM meetings
    WHERE id = NEW.meeting_id AND tenant_id = NEW.tenant_id AND type = 'breakfast'
  ) THEN
    RAISE EXCEPTION 'A breakfast event must belong to a breakfast meeting of the same chapter';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER breakfast_events_on_breakfast_meeting
  BEFORE INSERT OR UPDATE OF meeting_id, tenant_id ON breakfast_events
  FOR EACH ROW EXECUTE FUNCTION breakfast_event_on_breakfast_meeting();

-- Ticket payments are append-only (DL-039), same rules as subscription payments.
CREATE FUNCTION forbid_ticket_payment_mutation() RETURNS trigger AS $$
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
     OR NEW.breakfast_ticket_id IS DISTINCT FROM OLD.breakfast_ticket_id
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
CREATE TRIGGER ticket_payments_append_only
  BEFORE UPDATE OR DELETE ON "ticket_payments"
  FOR EACH ROW EXECUTE FUNCTION forbid_ticket_payment_mutation();

ALTER TABLE "ticket_payments"
  ADD CONSTRAINT "ticket_payments_amount_positive" CHECK (amount_minor > 0),
  ADD CONSTRAINT "ticket_payments_verified_pair" CHECK ((verified_at IS NULL) = (verified_by IS NULL));
ALTER TABLE "ticket_types"
  ADD CONSTRAINT "ticket_types_price_nonnegative" CHECK (price_minor >= 0);
ALTER TABLE "breakfast_tickets"
  ADD CONSTRAINT "breakfast_tickets_amounts_nonnegative"
    CHECK (amount_due_minor >= 0 AND amount_paid_minor >= 0 AND amount_verified_minor >= 0
           AND amount_verified_minor <= amount_paid_minor),
  ADD CONSTRAINT "breakfast_tickets_cancel_reason" CHECK ((status = 'cancelled') = (cancel_reason IS NOT NULL));
