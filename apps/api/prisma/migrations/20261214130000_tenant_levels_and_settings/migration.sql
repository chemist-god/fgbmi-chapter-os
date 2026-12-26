-- CreateEnum
CREATE TYPE "TenantLevel" AS ENUM ('organization', 'country', 'region', 'chapter');

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "level" "TenantLevel" NOT NULL DEFAULT 'chapter',
ALTER COLUMN "member_number_prefix" DROP NOT NULL;

-- CreateTable
CREATE TABLE "chapter_settings" (
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "chapter_settings_pkey" PRIMARY KEY ("tenant_id","key")
);

-- CreateIndex
CREATE INDEX "tenants_parent_tenant_id_idx" ON "tenants"("parent_tenant_id");

-- AddForeignKey
ALTER TABLE "chapter_settings" ADD CONSTRAINT "chapter_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Every chapter needs a member-number prefix; other levels have none.
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_chapter_prefix_check"
  CHECK ("level" <> 'chapter' OR "member_number_prefix" IS NOT NULL);
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_not_own_parent_check"
  CHECK ("parent_tenant_id" IS NULL OR "parent_tenant_id" <> "id");

-- Only chapters own members and units (DL-031).
CREATE OR REPLACE FUNCTION require_chapter_tenant() RETURNS trigger AS $$
BEGIN
  IF (SELECT "level" FROM "tenants" WHERE "id" = NEW."tenant_id") IS DISTINCT FROM 'chapter' THEN
    RAISE EXCEPTION '% rows can only belong to a chapter-level tenant', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER members_require_chapter
  BEFORE INSERT OR UPDATE OF "tenant_id" ON "members"
  FOR EACH ROW EXECUTE FUNCTION require_chapter_tenant();

CREATE TRIGGER org_units_require_chapter
  BEFORE INSERT OR UPDATE OF "tenant_id" ON "org_units"
  FOR EACH ROW EXECUTE FUNCTION require_chapter_tenant();
