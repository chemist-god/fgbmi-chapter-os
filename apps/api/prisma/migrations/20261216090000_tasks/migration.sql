-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('low', 'normal', 'high');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('todo', 'in_progress', 'under_review', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "TaskUpdateKind" AS ENUM ('comment', 'status_change');

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "priority" "TaskPriority" NOT NULL DEFAULT 'normal',
    "due_date" DATE,
    "status" "TaskStatus" NOT NULL DEFAULT 'todo',
    "created_by" UUID NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_assignees" (
    "task_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by" UUID NOT NULL,

    CONSTRAINT "task_assignees_pkey" PRIMARY KEY ("task_id","member_id")
);

-- CreateTable
CREATE TABLE "task_updates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "author_user_id" UUID NOT NULL,
    "kind" "TaskUpdateKind" NOT NULL,
    "from_status" "TaskStatus",
    "to_status" "TaskStatus",
    "body" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_updates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tasks_tenant_id_unit_id_status_idx" ON "tasks"("tenant_id", "unit_id", "status");

-- CreateIndex
CREATE INDEX "tasks_tenant_id_status_due_date_idx" ON "tasks"("tenant_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "task_assignees_tenant_id_member_id_idx" ON "task_assignees"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "task_updates_tenant_id_task_id_created_at_idx" ON "task_updates"("tenant_id", "task_id", "created_at");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "org_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_updates" ADD CONSTRAINT "task_updates_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Integrity (DL-048)
ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_completed_at_when_completed"
    CHECK (("status" = 'completed') = ("completed_at" IS NOT NULL));

ALTER TABLE "task_updates"
  ADD CONSTRAINT "task_updates_shape" CHECK (
    ("kind" = 'comment' AND "body" IS NOT NULL AND "from_status" IS NULL AND "to_status" IS NULL)
    OR ("kind" = 'status_change' AND "from_status" IS NOT NULL AND "to_status" IS NOT NULL)
  );

-- task_updates is the completion history: append-only.
CREATE FUNCTION forbid_task_update_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'task_updates is append-only' USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER task_updates_append_only
  BEFORE UPDATE OR DELETE ON "task_updates"
  FOR EACH ROW EXECUTE FUNCTION forbid_task_update_mutation();
