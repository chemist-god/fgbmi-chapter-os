import { join } from 'path';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

/** A whole number of at least `min`; a typo fails at start-up instead of disabling a limit. */
function int(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min)
    throw new Error(`${name} must be a whole number of at least ${min}`);
  return n;
}

export const STORAGE_DRIVERS = ['local', 'cloudinary'] as const;
export type StorageDriverName = (typeof STORAGE_DRIVERS)[number];

export const config = {
  get jwtSecret() {
    const s = required('JWT_SECRET');
    if (process.env.NODE_ENV === 'production' && s.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
    return s;
  },
  get accessTtlSeconds() {
    return int('ACCESS_TOKEN_TTL_SECONDS', 900);
  },
  get refreshTtlDays() {
    return int('REFRESH_TOKEN_TTL_DAYS', 30);
  },
  get cookieSecure() {
    return process.env.COOKIE_SECURE === 'true';
  },
  get webOrigin() {
    return (process.env.WEB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
  },
  /**
   * Proxies in front of the API whose X-Forwarded-For entry is trusted, so rate limits see the
   * real visitor. See docs/OPERATIONS.md §1 before changing it: too high lets a caller fake an IP.
   */
  get trustProxyHops() {
    return int('TRUST_PROXY_HOPS', 1, 0);
  },
  /**
   * Shared with the web app, which sends the visitor's address along with it (DL-084). Without it
   * the API only sees the hosting provider's own addresses and everybody shares one limit.
   */
  get proxySecret(): string | null {
    const s = process.env.PROXY_SECRET;
    if (!s) return null;
    if (s.length < 32) throw new Error('PROXY_SECRET must be at least 32 characters');
    return s;
  },
  /** Where uploaded files live: this server's disk (development) or Cloudinary. */
  get storageDriver(): StorageDriverName {
    const d = process.env.STORAGE_DRIVER || 'local';
    if (!(STORAGE_DRIVERS as readonly string[]).includes(d))
      throw new Error(`STORAGE_DRIVER must be one of ${STORAGE_DRIVERS.join(', ')}, not "${d}"`);
    return d as StorageDriverName;
  },
  get cloudinary() {
    const folder = process.env.CLOUDINARY_FOLDER || 'chapter-os';
    if (!/^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*$/.test(folder))
      throw new Error('CLOUDINARY_FOLDER may hold only letters, digits, "-", "_" and "/"');
    return {
      cloudName: required('CLOUDINARY_CLOUD_NAME'),
      apiKey: required('CLOUDINARY_API_KEY'),
      apiSecret: required('CLOUDINARY_API_SECRET'),
      folder,
      apiUrl: process.env.CLOUDINARY_API_URL || undefined,
    };
  },
  get storageDir() {
    return process.env.STORAGE_DIR || join(__dirname, '..', '..', 'storage');
  },
  /** Secret for signed file links. Falls back to a key derived from JWT_SECRET. */
  get fileLinkSecret() {
    return process.env.FILE_LINK_SECRET || `file-links:${this.jwtSecret}`;
  },
  /** `json` (default in production) or `pretty` (default elsewhere). */
  get logFormat(): 'json' | 'pretty' {
    const f = process.env.LOG_FORMAT ?? (process.env.NODE_ENV === 'production' ? 'json' : 'pretty');
    return f === 'json' ? 'json' : 'pretty';
  },
  /** Failed logins allowed per phone/email per 15 minutes, whatever the IP. */
  get loginIdentifierLimit() {
    return int('LOGIN_IDENTIFIER_LIMIT', 10);
  },
  get loginRateLimit() {
    return int('LOGIN_RATE_LIMIT', 30);
  },
};

/**
 * Check the whole configuration before the API starts, and report every problem at once. Without
 * this a missing value only shows up later, as a failed login or a lost upload.
 */
export function assertConfig(env: NodeJS.ProcessEnv = process.env): void {
  const problems: string[] = [];
  const check = (read: () => unknown) => {
    try {
      read();
    } catch (e) {
      problems.push((e as Error).message);
    }
  };
  check(() => required('DATABASE_URL'));
  check(() => config.jwtSecret);
  check(() => config.accessTtlSeconds);
  check(() => config.refreshTtlDays);
  check(() => config.loginIdentifierLimit);
  check(() => config.loginRateLimit);
  check(() => config.trustProxyHops);
  check(() => config.proxySecret);
  check(() => config.storageDriver === 'cloudinary' && config.cloudinary);
  if (env.NODE_ENV === 'production') {
    if (!config.cookieSecure) problems.push('COOKIE_SECURE must be true in production');
    if (!config.webOrigin.startsWith('https://'))
      problems.push('WEB_ORIGIN must be the https:// address of the web app in production');
    if (/change-me/.test(env.JWT_SECRET ?? ''))
      problems.push('JWT_SECRET is still the example value');
    if (!env.STORAGE_DRIVER)
      problems.push(
        'STORAGE_DRIVER must be set in production: "cloudinary", or "local" only with a persistent disk',
      );
  }
  if (problems.length)
    throw new Error(`Configuration problems:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
}
