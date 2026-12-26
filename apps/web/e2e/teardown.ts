import { execSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Drops the database this run created (and only that one: its name is recorded at start). */
export default function teardown() {
  const file = join(__dirname, '.e2e-db');
  if (!existsSync(file)) return;
  const { name, admin } = JSON.parse(readFileSync(file, 'utf8')) as { name: string; admin: string };
  if (!/^chapter_os_e2e_\d+$/.test(name)) throw new Error(`Unexpected e2e database ${name}`);
  execSync(`npx prisma db execute --url "${admin}" --stdin`, {
    cwd: join(__dirname, '..', '..', 'api'),
    input: `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  rmSync(file);
}
