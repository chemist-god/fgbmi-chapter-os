import { execSync } from 'child_process';
import { join } from 'path';

/**
 * Prepare the dedicated test database: apply pending migrations (non-destructive), then empty
 * every table. Refuses to run against anything that is not clearly a test database.
 */
export default async function globalSetup() {
  await import('./env');
  const url = process.env.DATABASE_URL ?? '';
  if (!/_test(\?|$)/.test(url)) {
    throw new Error(
      `Refusing to run integration tests against a non-test database: ${url.replace(/:[^:@/]+@/, ':***@')}`,
    );
  }
  execSync('npx prisma migrate deploy', {
    cwd: join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
  const { PrismaClient } = await import('@prisma/client');
  const { syncPermissionsAndRoles } = await import('../src/tenancy/provision');
  const prisma = new PrismaClient();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    await prisma.$executeRawUnsafe(
      `TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`,
    );
  }
  await syncPermissionsAndRoles(prisma);
  await prisma.$disconnect();
}
