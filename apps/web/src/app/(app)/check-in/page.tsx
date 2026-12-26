'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { addDays, type MeetingRow, type Paginated } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, MEETING_LABEL, todayAccra } from '@/lib/format';
import { Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui';

/** Shortcut for the door: jumps straight to today's meeting, or lets you pick a nearby one. */
export default function CheckInLauncher() {
  const router = useRouter();
  const today = todayAccra();
  const { data, isLoading } = useQuery({
    queryKey: ['meetings', 'nearby', today],
    queryFn: () =>
      api<Paginated<MeetingRow>>(
        `/meetings${qs({ from: addDays(today, -7), to: addDays(today, 7), pageSize: 20 })}`,
      ),
  });
  const todays =
    data?.data.filter((m) => m.meetingDate === today && m.status !== 'cancelled') ?? [];

  useEffect(() => {
    if (todays.length === 1) router.replace(`/meetings/${todays[0].id}`);
  }, [todays, router]);

  return (
    <>
      <PageHeader
        title="Door check-in"
        description="Choose the meeting you are checking people into."
      />
      <Card>
        {isLoading || todays.length === 1 ? (
          <Skeleton className="m-4 h-40" />
        ) : data?.data.length ? (
          <ul className="divide-y divide-line">
            {data.data.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-medium">{MEETING_LABEL[m.type]}</p>
                  <p className="text-sm text-ink-muted">
                    {formatDate(m.meetingDate, { weekday: 'long' })}
                    {m.meetingDate === today && ' · today'}
                  </p>
                </div>
                <Button asChild variant={m.meetingDate === today ? 'primary' : 'secondary'}>
                  <Link href={`/meetings/${m.id}`}>Open</Link>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No meetings this week">
            Ask the Secretary to generate the schedule.
          </EmptyState>
        )}
      </Card>
    </>
  );
}
