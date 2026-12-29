-- Since PostgreSQL 16, a user without superuser rights who creates a role becomes its member but
-- may not switch to it. The row-level security migration saw the membership and skipped its GRANT,
-- so on hosted databases (Neon, for example) every tenant-scoped query would be refused.
DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 160000 THEN
    IF NOT pg_has_role(current_user, 'chapter_app', 'SET') THEN
      EXECUTE format('GRANT chapter_app TO %I', current_user);
    END IF;
  END IF;
END $$;
