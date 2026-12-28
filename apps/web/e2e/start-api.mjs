// Prepares a throwaway database for the browser tests, then runs the built API against it.
// Called by Playwright's webServer (see playwright.config.ts). Never points at the dev database.
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const apiDir = join(import.meta.dirname, '..', '..', 'api');
const envFile = join(apiDir, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const base = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
if (!base) throw new Error('Set E2E_DATABASE_URL (or DATABASE_URL in apps/api/.env)');
// A new database for every run, so nothing is reset or overwritten; e2e/teardown.ts drops it.
const name = `chapter_os_e2e_${Date.now()}`;
const url = new URL(base);
url.pathname = `/${name}`;
const admin = new URL(base);
admin.pathname = '/postgres';
writeFileSync(
  join(import.meta.dirname, '.e2e-db'),
  JSON.stringify({ name, admin: admin.toString() }),
);

const env = {
  ...process.env,
  DATABASE_URL: url.toString(),
  PORT: process.env.E2E_API_PORT ?? '4100',
  WEB_ORIGIN: `http://localhost:${process.env.E2E_WEB_PORT ?? '3100'}`,
  COOKIE_SECURE: 'false',
  // Every test logs in from the same machine.
  LOGIN_RATE_LIMIT: '1000',
  LOGIN_IDENTIFIER_LIMIT: '1000',
  // Tests never touch a real Cloudinary account, whatever apps/api/.env says.
  STORAGE_DRIVER: 'local',
  STORAGE_DIR: mkdtempSync(join(tmpdir(), 'chapter-os-e2e-')),
  LOG_FORMAT: 'json',
};
const run = (cmd) => execSync(cmd, { cwd: apiDir, env, stdio: 'inherit' });

execSync(`npx prisma db execute --url "${admin}" --stdin`, {
  cwd: apiDir,
  env,
  input: `CREATE DATABASE "${name}"`,
  stdio: ['pipe', 'inherit', 'inherit'],
});
run('npx prisma migrate deploy');
run('npx tsx prisma/seed.ts');
run('npx tsx scripts/e2e-fixtures.ts');
if (!process.env.E2E_SKIP_BUILD) run('npx nest build');

const api = spawn(process.execPath, ['dist/main.js'], { cwd: apiDir, env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => api.kill(sig));
api.on('exit', (code) => process.exit(code ?? 0));
