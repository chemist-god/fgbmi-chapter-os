import { createHash, randomBytes } from 'crypto';
import { toISODate } from '@chapter-os/shared';

/** DB DATE column -> 'YYYY-MM-DD'. */
export const dateOut = (d: Date | null | undefined): string | null => (d ? toISODate(d) : null);

/** 'YYYY-MM-DD' -> Date at UTC midnight for a DATE column. */
export const dateIn = (s: string | null | undefined): Date | null =>
  s ? new Date(`${s}T00:00:00.000Z`) : null;

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export function paginate(page: number, pageSize: number) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

/** Shallow diff for audit logs: returns only changed keys. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const key of Object.keys(after)) {
    const bv = before[key] instanceof Date ? (before[key] as Date).toISOString() : before[key];
    const av = after[key] instanceof Date ? (after[key] as Date).toISOString() : after[key];
    if (JSON.stringify(bv) !== JSON.stringify(av)) {
      b[key] = bv ?? null;
      a[key] = av ?? null;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}
