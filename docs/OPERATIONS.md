# Operations runbook

For whoever deploys and looks after Chapter OS. Covers deployment, backups and the restore drill,
the browser tests and the database role. Hosting is not chosen yet (Q29); the steps below fit
any managed Postgres and Node host.

## 1. Deploy

1. Set the environment: `DATABASE_URL`, `JWT_SECRET` (≥ 32 characters), `WEB_ORIGIN`,
   `COOKIE_SECURE=true`, `STORAGE_DIR`, and `API_URL` for the web app. Never commit secrets.
2. The database user in `DATABASE_URL` owns the tables. On the first deploy it must be allowed to
   create the cluster-wide role `chapter_app` (`CREATEROLE`). Otherwise a DBA runs
   `CREATE ROLE chapter_app NOLOGIN; GRANT chapter_app TO <app user>;` beforehand (DL-075).
3. `pnpm --filter @chapter-os/api db:deploy` applies migrations; then
   `pnpm --filter @chapter-os/api db:sync-roles` updates permissions and system roles.
4. Build and start: `pnpm build`; API `node apps/api/dist/main.js`; web `pnpm --filter
@chapter-os/web start`.
5. Check `GET /api/v1/health` returns 200.

Never run `db:seed` or `db:reset` in production.

## 2. Backups and the restore drill

- **Backups:** the database provider's automated daily backups, kept at least 7 days (PRD §6).
  Before a risky migration, also take a manual dump:
  `pg_dump --format=custom --file backup-YYYYMMDD.dump "$DATABASE_URL"`.
- **Restore drill** (before go-live, then every quarter): `node scripts/restore-drill.mjs`. It
  dumps the database in `DATABASE_URL` without changing it, restores the dump into a new database
  `chapter_os_restore_<time>` on the same server, checks every table's row count matches and that
  row-level security survived, then drops only the database it created (`--keep` keeps it for
  inspection). Set `PG_BIN` if `pg_dump` is not on the PATH. For production, point it at a
  provider snapshot restored to a separate server, not at the live database.
- **Last drill:** 17 Dec 2026, local development database: 36 tables and 1,834 rows restored and
  matching, row-level security on 6 tables, 1.2 s.

To restore for real: create an empty database, `pg_restore --exit-on-error --dbname <new url>
backup.dump`, point `DATABASE_URL` at it, restart the API, then run `db:deploy` in case the dump
predates the latest migration.

## 2a. Retention purge

The API deletes data past its retention period once a day (DL-078; periods in
[PRIVACY_AND_RETENTION.md](PRIVACY_AND_RETENTION.md)): sessions 90 days after expiry or logout,
failed-login records after 24 hours, unfinished imports after 30 days, and raw import rows 30 days
after commit or undo. The result is logged as `purged {...}` under `Retention`. With several API
instances, set `RETENTION_JOB=off` on all but one (running it twice is harmless). To run it by
hand: `pnpm --filter @chapter-os/api db:purge`. It never touches members, money records or the
audit log.

## 3. Tests

| Command                                            | What it runs                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm test`                                        | Shared unit tests and API integration tests against `TEST_DATABASE_URL`                         |
| `pnpm e2e`                                         | Browser flows at 360 px and desktop (DL-077); creates, seeds and drops its own database per run |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check` | Static checks; all run in CI                                                                    |

The API's integration suite includes the load test (`test/performance.e2e-spec.ts`, DL-076): 500
members and two years of meetings, each dashboard under 1 s and 50 KB.

## 4. Database roles

| Role             | Used by                                      | Notes                                                                 |
| ---------------- | -------------------------------------------- | --------------------------------------------------------------------- |
| App user (owner) | Migrations; login, provisioning, scripts     | Owns the tables, so row-level security does not apply to it           |
| `chapter_app`    | Every tenant-scoped query (`SET LOCAL ROLE`) | NOLOGIN, no BYPASSRLS; sees only the current chapter's protected rows |
