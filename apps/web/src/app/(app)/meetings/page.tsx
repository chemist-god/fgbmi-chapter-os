'use client';

import Link from 'next/link';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Plus } from 'lucide-react';
import { addDays, MEETING_TYPES, type MeetingRow, type Paginated } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, MEETING_LABEL, todayAccra } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  StatusBadge,
  Table,
  Td,
  Th,
} from '@/components/ui';

export default function MeetingsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [generating, setGenerating] = useState(false);
  const today = todayAccra();

  const meetings = useQuery({
    queryKey: ['meetings', type, page],
    queryFn: () => api<Paginated<MeetingRow>>(`/meetings${qs({ type, page, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });

  const [form, setForm] = useState({
    type: 'monday',
    meetingDate: today,
    theme: '',
    speakerName: '',
    venue: '',
  });
  const create = useMutation({
    mutationFn: () => api('/meetings', { method: 'POST', body: form }),
    onSuccess: () => {
      setCreating(false);
      qc.invalidateQueries({ queryKey: ['meetings'] });
    },
  });
  const [range, setRange] = useState({ from: today, to: addDays(today, 90) });
  const generate = useMutation({
    mutationFn: () =>
      api<{ created: number; skipped: number }>('/meetings/generate-schedule', {
        method: 'POST',
        body: range,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['meetings'] }),
  });

  return (
    <>
      <PageHeader
        title="Meetings"
        description="Monday meetings every week; breakfast meetings on the last Saturday of each month."
        actions={
          can('meetings.manage') && (
            <>
              <Button variant="secondary" onClick={() => setGenerating(true)}>
                <CalendarPlus className="h-4 w-4" /> Generate schedule
              </Button>
              <Button onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" /> New meeting
              </Button>
            </>
          )
        }
      />
      <Card>
        <div className="border-b border-line p-4">
          <Select
            className="sm:w-56"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
            aria-label="Meeting type"
          >
            <option value="">All meeting types</option>
            {MEETING_TYPES.map((t) => (
              <option key={t} value={t}>
                {MEETING_LABEL[t]}
              </option>
            ))}
          </Select>
        </div>
        <ErrorNote error={meetings.error} />
        {meetings.isLoading ? (
          <Skeleton className="m-4 h-64" />
        ) : meetings.data?.data.length === 0 ? (
          <EmptyState title="No meetings yet">
            Use “Generate schedule” to create the next few months.
          </EmptyState>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Meeting</Th>
                  <Th className="hidden md:table-cell">Theme / speaker</Th>
                  <Th className="text-right">Present</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {meetings.data?.data.map((m) => (
                  <tr
                    key={m.id}
                    className={m.meetingDate === today ? 'bg-brand-50' : 'hover:bg-canvas'}
                  >
                    <Td className="whitespace-nowrap">
                      <Link href={`/meetings/${m.id}`} className="font-medium hover:underline">
                        {formatDate(m.meetingDate, { weekday: 'short' })}
                      </Link>
                      {m.meetingDate === today && (
                        <span className="ml-2 text-xs font-semibold text-brand-600">Today</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">{MEETING_LABEL[m.type]}</Td>
                    <Td className="hidden text-ink-muted md:table-cell">
                      {[m.theme, m.speakerName].filter(Boolean).join(' · ') || '—'}
                    </Td>
                    <Td className="text-right tabular-nums">{m.attendanceCount ?? 0}</Td>
                    <Td>
                      <StatusBadge status={m.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {meetings.data && (
              <Pagination
                page={page}
                pageSize={20}
                total={meetings.data.meta.total}
                onPage={setPage}
              />
            )}
          </>
        )}
      </Card>

      <Dialog open={creating} onOpenChange={setCreating} title="New meeting">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type" htmlFor="m-type">
              <Select
                id="m-type"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
              >
                {MEETING_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {MEETING_LABEL[t]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date" htmlFor="m-date">
              <Input
                id="m-date"
                type="date"
                required
                value={form.meetingDate}
                onChange={(e) => setForm({ ...form, meetingDate: e.target.value })}
              />
            </Field>
          </div>
          <Field label="Theme (optional)" htmlFor="m-theme">
            <Input
              id="m-theme"
              value={form.theme}
              onChange={(e) => setForm({ ...form, theme: e.target.value })}
            />
          </Field>
          <Field label="Speaker (optional)" htmlFor="m-speaker">
            <Input
              id="m-speaker"
              value={form.speakerName}
              onChange={(e) => setForm({ ...form, speakerName: e.target.value })}
            />
          </Field>
          <Field label="Venue (optional)" htmlFor="m-venue">
            <Input
              id="m-venue"
              value={form.venue}
              onChange={(e) => setForm({ ...form, venue: e.target.value })}
            />
          </Field>
          <ErrorNote error={create.error} />
          <Button type="submit" className="w-full" loading={create.isPending}>
            Create meeting
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={generating}
        onOpenChange={(o) => {
          setGenerating(o);
          if (!o) generate.reset();
        }}
        title="Generate schedule"
        description="Creates every Monday meeting and the last-Saturday breakfast in the range. Dates that already have a meeting are skipped."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            generate.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="From" htmlFor="g-from">
              <Input
                id="g-from"
                type="date"
                value={range.from}
                onChange={(e) => setRange({ ...range, from: e.target.value })}
              />
            </Field>
            <Field label="To" htmlFor="g-to">
              <Input
                id="g-to"
                type="date"
                value={range.to}
                onChange={(e) => setRange({ ...range, to: e.target.value })}
              />
            </Field>
          </div>
          <ErrorNote error={generate.error} />
          {generate.data && (
            <p className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good" role="status">
              Created {generate.data.created} meetings ({generate.data.skipped} already existed).
            </p>
          )}
          <Button type="submit" className="w-full" loading={generate.isPending}>
            Generate
          </Button>
        </form>
      </Dialog>
    </>
  );
}
