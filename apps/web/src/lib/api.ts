/**
 * Same-origin API client. Auth lives in httpOnly cookies, so the browser sends them
 * automatically. On 401 it refreshes the session once (single-flight) and retries.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }

  /** Field errors from VALIDATION_ERROR responses, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(
      (this.details as { path?: string; message?: string }[])
        .filter((d) => d.path)
        .map((d) => [d.path!, d.message ?? 'Invalid']),
    );
  }
}

let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin' })
    .then(async (r) => {
      if (r.ok) return true;
      const body = (await r.json().catch(() => null)) as { error?: { code?: string } } | null;
      // Another tab is renewing the session; give its new cookies a moment to arrive.
      if (body?.error?.code === 'REFRESH_RACE') await new Promise((done) => setTimeout(done, 500));
      return false;
    })
    .catch(() => false)
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

type Body = BodyInit | Record<string, unknown> | unknown[] | undefined;

export async function api<T = unknown>(
  path: string,
  init: Omit<RequestInit, 'body'> & { body?: Body } = {},
  retried = false,
): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(init.body && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
    body:
      init.body && !isForm && typeof init.body !== 'string'
        ? JSON.stringify(init.body)
        : (init.body as BodyInit),
  });

  const refreshable = !['/auth/login', '/auth/refresh', '/auth/logout'].includes(path);
  if (res.status === 401 && refreshable) {
    if (!retried) {
      // Retry once even if this tab lost a refresh race: another tab may have renewed the cookies.
      await refreshSession();
      return api<T>(path, init, true);
    }
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
  }

  if (!res.ok) {
    let payload: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      payload = await res.json();
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(
      res.status,
      payload.error?.code ?? 'HTTP_ERROR',
      payload.error?.message ??
        (res.status >= 500 ? 'Server error, please try again' : 'Request failed'),
      payload.error?.details,
    );
  }
  const type = res.headers.get('content-type') ?? '';
  return (type.includes('application/json') ? res.json() : res.text()) as Promise<T>;
}

export const qs = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};

export const newIdempotencyKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
