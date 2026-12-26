import { PrismaClient } from '@prisma/client';
import type { Tx } from '../prisma/tenant-scope';

/** Atomically increment and return a per-tenant counter. */
export async function nextCounter(
  db: PrismaClient | Tx,
  tenantId: string,
  key: string,
): Promise<number> {
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO tenant_counters (tenant_id, key, value) VALUES (${tenantId}::uuid, ${key}, 1)
    ON CONFLICT (tenant_id, key) DO UPDATE SET value = tenant_counters.value + 1
    RETURNING value`;
  return rows[0].value;
}

/** Next free member number, e.g. YEA-0042 (skips numbers taken by imported members). */
export async function nextMemberNumber(
  db: Tx,
  tenantId: string,
  prefix: string | null,
): Promise<string> {
  // Only chapters hold members, and a CHECK constraint guarantees every chapter has a prefix.
  if (!prefix) throw new Error('Members can only be numbered in a chapter tenant');
  for (;;) {
    const n = await nextCounter(db, tenantId, 'member_number');
    const candidate = `${prefix}-${String(n).padStart(4, '0')}`;
    const taken = await db.member.findFirst({ where: { tenantId, memberNumber: candidate } });
    if (!taken) return candidate;
  }
}
