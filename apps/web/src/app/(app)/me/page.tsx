'use client';

import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import type {
  CardRow,
  HeatmapDay,
  MemberDetail,
  PaymentRow,
  SubscriptionRow,
} from '@chapter-os/shared';
import { api } from '@/lib/api';
import { formatDate, formatMoney, formatPhone, fullName } from '@/lib/format';
import {
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  PageHeader,
  Skeleton,
  DuesStatusBadge,
  StatusBadge,
} from '@/components/ui';

const AttendanceHeatmap = dynamic(
  () => import('@/components/charts').then((m) => m.AttendanceHeatmap),
  {
    ssr: false,
    loading: () => <Skeleton className="h-24" />,
  },
);

/** Minimal member portal: own profile, attendance, dues and card (self permissions only). */
export default function MyProfilePage() {
  const profile = useQuery({
    queryKey: ['me', 'profile'],
    queryFn: () => api<MemberDetail>('/me/profile'),
  });
  const heatmap = useQuery({
    queryKey: ['me', 'heatmap'],
    queryFn: () => api<HeatmapDay[]>('/me/attendance/heatmap'),
  });
  const subs = useQuery({
    queryKey: ['me', 'subs'],
    queryFn: () => api<(SubscriptionRow & { payments: PaymentRow[] })[]>('/me/subscriptions'),
  });
  const cards = useQuery({ queryKey: ['me', 'cards'], queryFn: () => api<CardRow[]>('/me/cards') });

  if (profile.isLoading) return <Skeleton className="h-96" />;
  if (!profile.data) return <ErrorNote error={profile.error} />;
  const m = profile.data;
  const card = cards.data?.find((c) => c.status === 'issued' || c.status === 'pending');

  return (
    <div className="space-y-5">
      <PageHeader
        title={fullName(m)}
        description={`Member ${m.memberNumber}${m.joinDate ? ` · since ${formatDate(m.joinDate)}` : ''}`}
      />

      <Card>
        <CardHeader title="Attendance this year" />
        <div className="p-4 sm:p-5">
          {heatmap.isLoading ? (
            <Skeleton className="h-24" />
          ) : (
            <AttendanceHeatmap days={heatmap.data ?? []} />
          )}
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card>
          <CardHeader title="My dues" />
          {subs.data?.length ? (
            <ul className="divide-y divide-line">
              {subs.data.map((s) => (
                <li
                  key={s.id}
                  className="flex items-center justify-between gap-2 px-4 py-3 sm:px-5"
                >
                  <div>
                    <p className="text-sm font-medium">{s.plan.name}</p>
                    <p className="text-xs text-ink-muted">
                      {formatMoney(s.amountPaidMinor)} paid of {formatMoney(s.amountDueMinor)}
                    </p>
                  </div>
                  <DuesStatusBadge status={s.status} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No dues recorded" />
          )}
        </Card>

        <Card>
          <CardHeader title="Membership card" />
          <div className="p-4 sm:p-5">
            {card ? (
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm">{card.cardNumber}</span>
                <StatusBadge status={card.status} />
              </div>
            ) : (
              <p className="text-sm text-ink-muted">No card yet. Ask the Membership team.</p>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="My details"
          description="To correct anything, contact the Membership team."
        />
        <dl className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 sm:p-5">
          {[
            ['Phone', formatPhone(m.phone)],
            ['Email', m.email ?? '—'],
            ['Date of birth', m.dob ? formatDate(m.dob) : '—'],
            ['Profession', m.profession ?? '—'],
            ['Employer', m.employer ?? '—'],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs uppercase tracking-wide text-ink-muted">{k}</dt>
              <dd className="mt-0.5 break-words text-sm">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
