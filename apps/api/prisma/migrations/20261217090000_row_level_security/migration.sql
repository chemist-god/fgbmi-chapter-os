-- Row-level security (DL-020, DL-075): a second line of tenant isolation under the Prisma
-- tenant-scope extension. Tenant-scoped queries run in a transaction that sets
-- `app.tenant_id` and switches to the non-owner role `chapter_app` (SET LOCAL ROLE), so the
-- policies below apply to them. The owner (the migration and connection user) is not subject to
-- RLS, which keeps explicit cross-tenant paths (login, provisioning, scripts) working.

-- The role is cluster-wide; create it once. NOLOGIN: nobody connects as it directly.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chapter_app') THEN
    CREATE ROLE chapter_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;

-- The connection user must be able to SET ROLE chapter_app.
DO $$
BEGIN
  IF NOT pg_has_role(current_user, 'chapter_app', 'MEMBER') THEN
    EXECUTE format('GRANT chapter_app TO %I', current_user);
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO chapter_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO chapter_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO chapter_app;
-- Tables added by later migrations (run by the same user) get the same grants.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO chapter_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO chapter_app;

-- The tenant a transaction may touch; NULL (unset) matches nothing, so a missing setting fails closed.
CREATE FUNCTION app_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

-- Members and the money tables.
ALTER TABLE "members" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "members" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "member_subscriptions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_subscriptions" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "subscription_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "subscription_payments" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "breakfast_tickets" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "breakfast_tickets" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "ticket_payments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ticket_payments" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());

ALTER TABLE "finance_entries" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "finance_entries" TO chapter_app
  USING ("tenant_id" = app_tenant_id()) WITH CHECK ("tenant_id" = app_tenant_id());
