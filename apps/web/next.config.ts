import type { NextConfig } from 'next';
import { join } from 'path';

const API_URL = (process.env.API_URL || 'http://localhost:4000').replace(/\/+$/, '');
// Rewrites are fixed at build time, so a missing API_URL needs a new deployment, not a restart.
if (process.env.VERCEL && !process.env.API_URL)
  console.warn('API_URL is not set: the site will deploy, but login and all data will fail.');
if (process.env.VERCEL && !process.env.PROXY_SECRET)
  console.warn('PROXY_SECRET is not set: all visitors will share one login limit.');

const nextConfig: NextConfig = {
  transpilePackages: ['@chapter-os/shared'],
  poweredByHeader: false,
  outputFileTracingRoot: join(__dirname, '..', '..'),
  // Linting runs once for the whole monorepo (pnpm lint), not inside next build.
  eslint: { ignoreDuringBuilds: true },
  // Same-origin API (PRD §5 #11): the browser only talks to this origin, so auth cookies are
  // first-party and no cross-site cookie setup is needed.
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${API_URL}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(), microphone=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
