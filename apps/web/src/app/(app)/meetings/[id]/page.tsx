'use client';

import Link from 'next/link';
import { use, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Search, Trash2, UserCheck } from 'lucide-react';
import type {
  AttendanceRow,
  CheckInResult,
  MeetingRow,
  MemberBasic,
  Paginated,
} from '@chapter-os/shared';
import { api, ApiError, newIdempotencyKey, qs } from '@/lib/api';
import { formatDate, formatPhone, formatTime, fullName, MEETING_LABEL } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Input,
  Skeleton,
  StatusBadge,
} from '@/components/ui';

/**
 * Door check-in. Built for a phone at the venue entrance: one search box, one tap per person.
 * Every tap carries a fresh idempotency key, so retries on a weak connection never duplicate.
 */
export default function MeetingCheckInPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const can = useCan();
  const qc = useQueryClient();
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const q = useDebounced(search, 200);

  const meeting = useQuery({
    queryKey: ['meeting', id],
    queryFn: () => api<MeetingRow>(`/meetings/${id}`),
  });
  const attendance = useQuery({
    queryKey: ['attendance', id],
    queryFn: () => api<AttendanceRow[]>(`/meetings/${id}/attendance`),
    enabled: can('attendance.read'),
    refetchInterval: 15_000, // several officers can check people in at once
  });
  const results = useQuery({
    queryKey: ['checkin-search', q],
    queryFn: () =>
      api<Paginated<MemberBasic>>(`/members${qs({ search: q, status: 'active', pageSize: 8 })}`),
    enabled: q.trim().length >= 2,
  });
  const present = useMemo(
    () => new Set(attendance.data?.map((a) => a.member.id)),
    [attendance.data],
  );

  const checkIn = useMutation({
    mutationFn: (m: MemberBasic) =>
      api<CheckInResult>(`/meetings/${id}/attendance`, {
        method: 'POST',
        body: { memberId: m.id, method: 'manual', idempotencyKey: newIdempotencyKey() },
      }),
    onMutate: async (m) => {
      // Optimistic: show the person as present immediately.
      await qc.cancelQueries({ queryKey: ['attendance', id] });
      const prev = qc.getQueryData<AttendanceRow[]>(['attendance', id]);
      qc.setQueryData<AttendanceRow[]>(['attendance', id], (old = []) => [
        {
          id: `pending-${m.id}`,
          meetingId: id,
          member: m,
          checkedInAt: new Date().toISOString(),
          method: 'manual',
        },
        ...old,
      ]);
      return { prev };
    },
    onError: (_e, _m, ctx) => ctx?.prev && qc.setQueryData(['attendance', id], ctx.prev),
    onSuccess: (r, m) => {
      setFlash(
        r.status === 'existing'
          ? `${m.firstName} was already checked in`
          : `${fullName(m)} checked in`,
      );
      setSearch('');
      searchRef.current?.focus();
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['attendance', id] });
      qc.invalidateQueries({ queryKey: ['meeting', id] });
    },
  });

  const remove = useMutation({
    mutationFn: (recordId: string) => api(`/attendance/${recordId}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['attendance', id] }),
  });

  if (meeting.isLoading) return <Skeleton className="h-96" />;
  if (!meeting.data) return <ErrorNote error={meeting.error} />;
  const m = meeting.data;
  const cancelled = m.status === 'cancelled';
  const canRecord = can('attendance.record') && !cancelled;

  return (
    <div className="space-y-4">
      <Link
        href="/meetings"
        className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> Meetings
      </Link>

      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-ink-muted">
              {formatDate(m.meetingDate, { weekday: 'long' })}
            </p>
            <h1 className="text-xl font-semibold">{MEETING_LABEL[m.type]}</h1>
            {(m.theme || m.speakerName) && (
              <p className="mt-1 text-sm text-ink-muted">
                {[m.theme, m.speakerName].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="text-4xl font-semibold tabular-nums text-brand-700">
              {attendance.data?.length ?? m.attendanceCount ?? 0}
            </p>
            <p className="text-xs text-ink-muted">present</p>
            <div className="mt-1">
              <StatusBadge status={m.status} />
            </div>
          </div>
        </div>
      </Card>

      {canRecord && (
        <Card className="p-4 sm:p-5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-muted" />
            <Input
              ref={searchRef}
              autoFocus
              className="h-14 pl-11 text-base"
              placeholder="Type a name, member number or phone"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setFlash(null);
              }}
              aria-label="Find member to check in"
            />
          </div>
          {flash && (
            <p
              className="mt-3 flex items-center gap-2 rounded-lg bg-good-soft px-3 py-2 text-sm text-good"
              role="status"
            >
              <Check className="h-4 w-4" /> {flash}
            </p>
          )}
          {checkIn.error && (
            <div className="mt-3">
              <ErrorNote
                error={
                  checkIn.error instanceof ApiError
                    ? checkIn.error
                    : new Error('No connection — tap Check in again. It will not be counted twice.')
                }
              />
            </div>
          )}
          {q.trim().length >= 2 && (
            <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
              {results.isLoading ? (
                <li className="p-3">
                  <Skeleton className="h-10" />
                </li>
              ) : results.data?.data.length === 0 ? (
                <li className="p-4 text-sm text-ink-muted">No active member matches “{q}”.</li>
              ) : (
                results.data?.data.map((r) => {
                  const isIn = present.has(r.id);
                  return (
                    <li key={r.id} className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{fullName(r)}</p>
                        <p className="text-xs text-ink-muted">
                          {r.memberNumber} · {formatPhone(r.phone)}
                        </p>
                      </div>
                      {isIn ? (
                        <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-good">
                          <Check className="h-4 w-4" /> Present
                        </span>
                      ) : (
                        <Button
                          size="lg"
                          className="shrink-0"
                          onClick={() => checkIn.mutate(r)}
                          disabled={checkIn.isPending}
                        >
                          <UserCheck className="h-5 w-5" /> Check in
                        </Button>
                      )}
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </Card>
      )}

      {can('attendance.read') && (
        <Card>
          <CardHeader title="Present" description="Most recent first" />
          {attendance.isLoading ? (
            <Skeleton className="m-4 h-40" />
          ) : attendance.data?.length ? (
            <ul className="divide-y divide-line">
              {attendance.data.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/members/${a.member.id}`}
                      className="block truncate text-sm font-medium hover:underline"
                    >
                      {a.member.firstName} {a.member.lastName}
                    </Link>
                    <p className="text-xs text-ink-muted">
                      {a.member.memberNumber} · {formatTime(a.checkedInAt)}
                      {a.method === 'qr' ? ' · card scan' : ''}
                    </p>
                  </div>
                  {can('attendance.delete') && !a.id.startsWith('pending-') && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${a.member.firstName}`}
                      onClick={() => {
                        if (
                          confirm(
                            `Remove ${a.member.firstName} ${a.member.lastName} from this meeting?`,
                          )
                        )
                          remove.mutate(a.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No one checked in yet" />
          )}
        </Card>
      )}
    </div>
  );
}
