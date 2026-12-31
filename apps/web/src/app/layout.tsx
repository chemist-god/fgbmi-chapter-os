import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { Providers } from '@/lib/providers';

/** Onest with a cedi sign added (src/fonts/README.md). Served from this site, so it works offline. */
const chapterSans = localFont({
  src: '../fonts/chapter-sans.woff2',
  weight: '100 900',
  variable: '--font-chapter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'Chapter OS', template: '%s · Chapter OS' },
  description: 'FGBMI Young Executives chapter: members, attendance and dues',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#12305f',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GH" className={chapterSans.variable}>
      <body className="min-h-dvh font-sans antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
