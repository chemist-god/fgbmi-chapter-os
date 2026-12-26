-- CreateEnum
CREATE TYPE "AnnouncementAudience" AS ENUM ('all_members', 'staff');

-- CreateEnum
CREATE TYPE "AnnouncementStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateTable
CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL DEFAULT 'all_members',
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'draft',
    "publish_at" TIMESTAMPTZ(3),
    "published_by" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "announcements_tenant_id_status_publish_at_idx" ON "announcements"("tenant_id", "status", "publish_at");


-- Integrity (DL-074)
ALTER TABLE "announcements"
  ADD CONSTRAINT "announcements_title_length" CHECK (char_length("title") BETWEEN 3 AND 200),
  ADD CONSTRAINT "announcements_body_length" CHECK (char_length("body") BETWEEN 1 AND 10000),
  ADD CONSTRAINT "announcements_published_pair" CHECK (("publish_at" IS NULL) = ("published_by" IS NULL)),
  ADD CONSTRAINT "announcements_published_has_date" CHECK ("status" <> 'published' OR "publish_at" IS NOT NULL),
  ADD CONSTRAINT "announcements_archived_date" CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL));
