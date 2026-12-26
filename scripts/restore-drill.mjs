#!/usr/bin/env node
// Backup restore drill (PRD §6 Reliability, ROADMAP M6 item 5). Read-only on the source:
//   1. pg_dump the database in DATABASE_URL (custom format) to a file;
//   2. create a new, empty database chapter_os_restore_<time> on the same server;
//   3. pg_restore the dump into it;
//   4. compare the row count of every table, source against restored;
//   5. drop the database this drill created (pass --keep to inspect it instead).
// Usage: node scripts/restore-drill.mjs [--keep]   (PG_BIN may point at the PostgreSQL bin folder)
// For production, run it against a restored provider snapshot or a dump, never by writing to prod.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const envFile = join(root, 'apps', 'api', '.env');
if (!process.env.DATABASE_URL && existsSync(envFile)) process.loadEnvFile(envFile);
const source = process.env.DATABASE_URL;
if (!source) throw new Error('Set DATABASE_URL');
const keep = process.argv.includes('--keep');

const bin = (name) => (process.env.PG_BIN ? join(process.env.PG_BIN, name) : name);
const pg = (name, args, opts = {}) =>
  execFileSync(bin(name), args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...opts });
/** SQL goes on stdin: quoting SQL inside command-line arguments is unreliable on Windows. */
const sql = (url, text) =>
  pg('psql', [url, '-At', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], { input: text });

const target = new URL(source);
const name = `chapter_os_restore_${Date.now()}`;
target.pathname = `/${name}`;
const admin = new URL(source);
admin.pathname = '/postgres';

const counts = (url) => {
  const tables = sql(url, "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1;")
    .split(/\r?\n/)
    .filter(Boolean);
  const query = tables.map((t) => `SELECT '${t}', count(*) FROM "${t}"`).join(' UNION ALL ');
  return new Map(
    sql(url, `${query};`)
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.split('\t'))
      .map(([t, n]) => [t, Number(n)]),
  );
};

const started = Date.now();
const file = join(mkdtempSync(join(tmpdir(), 'chapter-os-drill-')), 'backup.dump');
pg('pg_dump', ['--format=custom', '--file', file, source]);
console.log(`1. dump: ${(statSync(file).size / 1024).toFixed(0)} KB`);

sql(admin.toString(), `CREATE DATABASE "${name}";`);
try {
  pg('pg_restore', ['--exit-on-error', '--dbname', target.toString(), file]);
  console.log(`2. restored into ${name}`);

  const before = counts(source);
  const after = counts(target.toString());
  const diffs = [...before].filter(([t, n]) => after.get(t) !== n);
  const rows = [...before.values()].reduce((a, b) => a + b, 0);
  if (diffs.length) {
    for (const [t, n] of diffs) console.error(`   ${t}: source ${n}, restored ${after.get(t)}`);
    throw new Error(`Restore drill FAILED: ${diffs.length} tables differ`);
  }
  console.log(`3. ${before.size} tables, ${rows} rows: all counts match`);

  const rls = sql(target.toString(), 'SELECT count(*) FROM pg_class WHERE relrowsecurity;').trim();
  console.log(`4. row-level security on ${rls} tables after restore`);
  console.log(`Restore drill passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} finally {
  if (keep) console.log(`Kept ${name} for inspection (drop it when done).`);
  else sql(admin.toString(), `DROP DATABASE IF EXISTS "${name}" WITH (FORCE);`);
}
