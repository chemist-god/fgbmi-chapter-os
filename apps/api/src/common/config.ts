import { join } from 'path';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  get jwtSecret() {
    const s = required('JWT_SECRET');
    if (process.env.NODE_ENV === 'production' && s.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    return s;
  },
  get accessTtlSeconds() {
    return Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900);
  },
  get refreshTtlDays() {
    return Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 30);
  },
  get cookieSecure() {
    return process.env.COOKIE_SECURE === 'true';
  },
  get webOrigin() {
    return process.env.WEB_ORIGIN ?? 'http://localhost:3000';
  },
  /** Where uploaded files live. Only `local` exists until a hosting provider is chosen (Q29). */
  get storageDriver(): 'local' {
    const d = process.env.STORAGE_DRIVER ?? 'local';
    if (d !== 'local') throw new Error(`Unsupported STORAGE_DRIVER "${d}"`);
    return d;
  },
  get storageDir() {
    return process.env.STORAGE_DIR ?? join(__dirname, '..', '..', 'storage');
  },
  /** Secret for signed file links. Falls back to a key derived from JWT_SECRET. */
  get fileLinkSecret() {
    return process.env.FILE_LINK_SECRET ?? `file-links:${this.jwtSecret}`;
  },
  /** `json` (default in production) or `pretty` (default elsewhere). */
  get logFormat(): 'json' | 'pretty' {
    const f = process.env.LOG_FORMAT ?? (process.env.NODE_ENV === 'production' ? 'json' : 'pretty');
    return f === 'json' ? 'json' : 'pretty';
  },
  /** Failed logins allowed per phone/email per 15 minutes, whatever the IP. */
  get loginIdentifierLimit() {
    return Number(process.env.LOGIN_IDENTIFIER_LIMIT ?? 10);
  },
  get loginRateLimit() {
    return Number(process.env.LOGIN_RATE_LIMIT ?? 30);
  },
};
