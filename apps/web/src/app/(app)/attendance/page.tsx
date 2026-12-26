'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { addDays, type AbsenteesReport, type TrendPoint } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatPhone, fullName, todayAccra } from '@/lib/format';
import {
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
} from '@/components/ui';

const AttendanceTrendChart = dynamic(
  () => import('@/components/charts').then((m) => m.AttendanceTrendChart),
  {
    ssr: false,
    loading: () => <Skeleton className="m-4 h-72" />,
  },
);

export default function AttendancePage() {
  const today = todayAccra();
  const [range, setRange] = useState({ from: addDays(today, -182), to: today });
  const [type, setType] = useState('');
  // null = the chapter's absentee threshold setting
  const [consecutive, setConsecutive] = useState<number | null>(null);

  const trend = useQuery({
    queryKey: ['trend', range, type],
    queryFn: () => api<TrendPoint[]>(`/analytics/attendance/trend${qs({ ...range, type })}`),
  });
  const absentees = useQuery({
    queryKey: ['absentees', consecutive],
    queryFn: () =>
      api<AbsenteesReport>(
        `/analytics/attendance/absentees${qs({ consecutive: consecutive ?? undefined })}`,
      ),
  });
  const shown = consecutive ?? absentees.data?.consecutive;

  const avg = (t: 'monday' | 'breakfast') => {
    const pts = trend.data?.filter((p) => p.type === t) ?? [];
    return pts.length ? Math.round(pts.reduce((s, p) => s + p.members, 0) / pts.length) : null;
  };

  return (
    <>
      <PageHeader title="Attendance" description="How many members come, and who needs a call." />

      {/* Filters: one row above the charts */}
      <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-3">
        <Field label="From" htmlFor="from">
          <Input
            id="from"
            type="date"
            value={range.from}
            max={range.to}
            onChange={(e) => setRange({ ...range, from: e.target.value })}
          />
        </Field>
        <Field label="To" htmlFor="to">
          <Input
            id="to"
            type="date"
            value={range.to}
            min={range.from}
            onChange={(e) => setRange({ ...range, to: e.target.value })}
          />
        </Field>
        <Field label="Meetings" htmlFor="type">
          <Select id="type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Monday and breakfast</option>
            <option value="monday">Monday only</option>
            <option value="breakfast">Breakfast only</option>
          </Select>
        </Field>
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="text-sm text-ink-muted">Average per Monday</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{avg('monday') ?? '—'}</p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-ink-muted">Average per breakfast</p>
          <p className="mt-1 text-3xl font-semibold tabular-nums">{avg('breakfast') ?? '—'}</p>
        </Card>
      </div>

      <Card className="mb-5">
        <CardHeader
          title="Members present per meeting"
          description={`${formatDate(range.from)} – ${formatDate(range.to)}`}
        />
        {trend.isLoading ? (
          <Skeleton className="m-4 h-72" />
        ) : (
          <AttendanceTrendChart data={trend.data ?? []} height={300} />
        )}
      </Card>

      <Card>
        <CardHeader
          title="Absentees needing follow-up"
          description={
            absentees.data?.meetings.length
              ? `Active members who missed each of the last ${shown} Mondays (${absentees.data.meetings
                  .map((d) => formatDate(d ?? '', { year: undefined }))
                  .join(', ')})`
              : undefined
          }
          action={
            <Select
              className="w-40"
              value={consecutive ?? ''}
              onChange={(e) => setConsecutive(e.target.value ? Number(e.target.value) : null)}
              aria-label="Missed in a row"
            >
              <option value="">
                Chapter default{absentees.data && consecutive === null ? ` (${shown})` : ''}
              </option>
              {[2, 3, 4, 6, 8].map((n) => (
                <option key={n} value={n}>
                  Missed {n} in a row
                </option>
              ))}
            </Select>
          }
        />
        {absentees.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : absentees.data?.members.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Member</Th>
                <Th>Phone</Th>
                <Th>Last attended</Th>
              </tr>
            </thead>
            <tbody>
              {absentees.data.members.map((m) => (
                <tr key={m.id}>
                  <Td>
                    <Link href={`/members/${m.id}`} className="font-medium hover:underline">
                      {fullName(m)}
                    </Link>
                    <span className="block text-xs text-ink-muted">{m.memberNumber}</span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    {m.phone ? (
                      <a href={`tel:${m.phone}`} className="text-brand-600">
                        {formatPhone(m.phone)}
                      </a>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {m.lastAttended ? formatDate(m.lastAttended) : 'Never'}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState title="No one to follow up">
            Every active member attended at least one of these meetings.
          </EmptyState>
        )}
      </Card>
    </>
  );
}
