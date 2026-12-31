'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarDays,
  Coffee,
  CreditCard,
  IdCard,
  Home,
  LogOut,
  Menu,
  FileText,
  ListChecks,
  Megaphone,
  Network,
  PhoneCall,
  ScrollText,
  ScanLine,
  Settings,
  UserCircle,
  Wallet,
  Users,
  X,
} from 'lucide-react';
import { REPORT_ACCESS, type PermissionKey, type SelfPermission } from '@chapter-os/shared';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/session';
import { cn } from '@/lib/utils';
import { Logo } from './brand';
import { Skeleton } from './ui';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: PermissionKey | SelfPermission;
  /** Shown when the user holds any of these. */
  anyOf?: readonly (PermissionKey | SelfPermission)[];
}

const NAV: NavItem[] = [
  { href: '/', label: 'Overview', icon: Home },
  { href: '/announcements', label: 'Announcements', icon: Megaphone },
  { href: '/check-in', label: 'Door check-in', icon: ScanLine, permission: 'attendance.record' },
  { href: '/members', label: 'Members', icon: Users, permission: 'members.read' },
  { href: '/cards', label: 'Cards', icon: IdCard, permission: 'cards.read' },
  { href: '/meetings', label: 'Meetings', icon: CalendarDays, permission: 'meetings.read' },
  { href: '/attendance', label: 'Attendance', icon: BarChart3, permission: 'analytics.attendance' },
  { href: '/subscriptions', label: 'Dues', icon: CreditCard, permission: 'subscriptions.read' },
  { href: '/finance', label: 'Finance', icon: Wallet, permission: 'finance.read' },
  { href: '/breakfast', label: 'Breakfast', icon: Coffee, permission: 'breakfast.read' },
  {
    href: '/follow-ups',
    label: 'Follow-ups',
    icon: PhoneCall,
    anyOf: ['follow_ups.read', 'follow_ups.manage', 'follow_ups.update_assigned'],
  },
  {
    href: '/reports',
    label: 'Reports',
    icon: FileText,
    anyOf: REPORT_ACCESS,
  },
  { href: '/units', label: 'Units & roles', icon: Network, permission: 'units.read' },
  {
    href: '/tasks',
    label: 'Tasks',
    icon: ListChecks,
    anyOf: ['tasks.manage', 'tasks.update_assigned'],
  },
  { href: '/audit', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
  { href: '/settings', label: 'Settings', icon: Settings, permission: 'settings.manage' },
  { href: '/me', label: 'My profile', icon: UserCircle, permission: 'self.read_profile' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: me, isLoading } = useMe();
  const can = useCan();
  const [open, setOpen] = useState(false);

  const items = NAV.filter(
    (i) => (!i.permission || can(i.permission)) && (!i.anyOf || i.anyOf.some((p) => can(p))),
  );
  const isActive = (href: string) =>
    href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/');

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    queryClient.clear();
    router.replace('/login');
  }

  const nav = (
    <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3" aria-label="Main">
      {isLoading
        ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-10" />)
        : items.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              aria-current={isActive(href) ? 'page' : undefined}
              className={cn(
                'flex h-11 shrink-0 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                isActive(href)
                  ? 'bg-brand-600 text-white'
                  : 'text-brand-100 hover:bg-brand-700 hover:text-white',
              )}
            >
              <Icon className="h-5 w-5 shrink-0" />
              {label}
            </Link>
          ))}
    </nav>
  );

  const footer = (
    <div className="border-t border-brand-700 p-3">
      {me?.member && (
        <p className="truncate px-3 pb-2 text-sm text-brand-100">
          {me.member.firstName} {me.member.lastName}
          <span className="block text-xs text-brand-100/70">
            {me.assignments[0]?.roleName ?? 'Member'}
          </span>
        </p>
      )}
      <button
        onClick={logout}
        className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-brand-100 hover:bg-brand-700 hover:text-white"
      >
        <LogOut className="h-5 w-5" /> Log out
      </button>
    </div>
  );

  const brand = (
    <div className="flex h-16 shrink-0 items-center gap-2 px-5">
      <Logo className="size-8" />
      <div className="leading-tight">
        <p className="text-sm font-semibold text-white">Chapter OS</p>
        <p className="max-w-[11rem] truncate text-xs text-brand-100/80">
          {me?.tenant?.name ?? 'FGBMI'}
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col bg-brand-800 lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>

      {/* Mobile top bar + drawer */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-brand-800 px-3 lg:hidden">
        <button
          onClick={() => setOpen(true)}
          className="rounded-lg p-2 text-white hover:bg-brand-700"
          aria-label="Open menu"
        >
          <Menu className="h-6 w-6" />
        </button>
        <p className="truncate text-sm font-semibold text-white">
          {me?.tenant?.name ?? 'Chapter OS'}
        </p>
        <span className="w-10" />
      </header>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-brand-800 shadow-xl">
            <div className="flex items-center justify-between pr-2">
              {brand}
              <button
                onClick={() => setOpen(false)}
                className="rounded-lg p-2 text-white"
                aria-label="Close menu"
              >
                <X className="h-6 w-6" />
              </button>
            </div>
            {nav}
            {footer}
          </aside>
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
