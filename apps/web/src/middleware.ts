import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC = ['/login', '/accept-invite'];

/** Send visitors without a session to the login page. The API still enforces every permission. */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (req.cookies.has('cos_session') || req.cookies.has('access_token')) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|icon.svg|manifest.webmanifest|sw.js|favicon.ico).*)',
  ],
};
