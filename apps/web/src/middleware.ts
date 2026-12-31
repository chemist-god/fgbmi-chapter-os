import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = ['/login', '/accept-invite'];

/**
 * Pass the visitor's address to the API, with a secret that proves it comes from this app. The API
 * itself only sees the hosting provider's addresses, and its rate limits need the real one (DL-084).
 */
function forwardToApi(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.delete('x-client-ip');
  headers.delete('x-proxy-secret');
  const secret = process.env.PROXY_SECRET;
  // Vercel sets x-real-ip itself; a visitor cannot choose it.
  const ip = process.env.VERCEL ? req.headers.get('x-real-ip') : null;
  if (secret && ip) {
    headers.set('x-client-ip', ip);
    headers.set('x-proxy-secret', secret);
  }
  return NextResponse.next({ request: { headers } });
}

/** Send visitors without a session to the login page. The API still enforces every permission. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith('/api/')) return forwardToApi(req);
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (req.cookies.has('cos_session') || req.cookies.has('access_token')) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|icon.svg|manifest.webmanifest|sw.js|favicon.ico).*)'],
};
