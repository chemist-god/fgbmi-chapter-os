-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('member_photo');

-- photo_key was never written by any code path; refuse to drop it if that ever changed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM members WHERE photo_key IS NOT NULL) THEN
    RAISE EXCEPTION 'members.photo_key has values; migrate them to files before dropping';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "members" DROP COLUMN "photo_key",
ADD COLUMN     "photo_file_id" UUID;

-- CreateTable
CREATE TABLE "files" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "purpose" "FilePurpose" NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "sha256" TEXT NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "files_storage_key_key" ON "files"("storage_key");

-- CreateIndex
CREATE INDEX "files_tenant_id_purpose_idx" ON "files"("tenant_id", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "members_photo_file_id_key" ON "members"("photo_file_id");

-- AddForeignKey
ALTER TABLE "members" ADD CONSTRAINT "members_photo_file_id_fkey" FOREIGN KEY ("photo_file_id") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Sizes are positive and bounded by the upload limit.
ALTER TABLE "files" ADD CONSTRAINT "files_size_check" CHECK (size_bytes > 0 AND size_bytes <= 10485760);
