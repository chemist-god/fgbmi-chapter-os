'use client';

import Link from 'next/link';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  toMinor,
  type BreakfastEventRow,
  type MeetingRow,
  type Paginated,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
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
  Table,
  Td,
  Th,
} from '@/components/ui';

export default function BreakfastListPage() {
  const can = useCan();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);

  const events = useQuery({
    queryKey: ['breakfast-events', page],
    queryFn: () =>
      api<Paginated<BreakfastEventRow>>(`/breakfast-meetings${qs({ page, pageSize: 20 })}`),
    placeholderData: keepPreviousData,
  });
  const meetings = useQuery({
    queryKey: ['meetings', 'breakfast'],
    queryFn: () =>
      api<Paginated<MeetingRow>>(`/meetings${qs({ type: 'breakfast', pageSize: 100 })}`),
    enabled: open,
  });

  const [form, setForm] = useState({ meetingId: '', price: '' });
  const [priceErr, setPriceErr] = useState<string>();
  const create = useMutation({
    mutationFn: (standardPriceMinor: number) =>
      api<BreakfastEventRow>('/breakfast-meetings', {
        method: 'POST',
        body: { meetingId: form.meetingId, standardPriceMinor },
      }),
    onSuccess: () => {
      setOpen(false);
      setForm({ meetingId: '', price: '' });
      qc.invalidateQueries({ queryKey: ['breakfast-events'] });
    },
  });

  const withSales = new Set(events.data?.data.map((e) => e.meeting.id));
  const candidates =
    meetings.data?.data.filter((m) => m.status !== 'cancelled' && !withSales.has(m.id)) ?? [];

  return (
    <>
      <PageHeader
        title="Breakfast"
        description="Tickets for breakfast meetings: who is coming, who has paid and whom to call. Payments are recorded manually."
        actions={
          can('breakfast.manage') && (
            <Button
              onClick={() => {
                create.reset();
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Open ticket sales
            </Button>
          )
        }
      />
      <Card>
        <ErrorNote error={events.error} />
        {events.isLoading ? (
          <Skeleton className="m-4 h-48" />
        ) : !events.data?.data.length ? (
          <EmptyState title="No breakfast ticket sales yet">
            {can('breakfast.manage')
              ? 'Schedule a breakfast meeting under Meetings, then open ticket sales for it here.'
              : 'Finance has not opened ticket sales for a breakfast yet.'}
          </EmptyState>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Breakfast</Th>
                  <Th className="text-right">Tickets</Th>
                  <Th className="text-right">Not yet paid</Th>
                  <Th className="hidden text-right sm:table-cell">Recorded / due</Th>
                </tr>
              </thead>
              <tbody>
                {events.data.data.map((e) => (
                  <tr key={e.id}>
                    <Td>
                      <Link href={`/breakfast/${e.id}`} className="font-medium hover:underline">
                        {formatDate(e.meeting.meetingDate)}
                      </Link>
                      {e.meeting.theme && (
                        <p className="text-xs text-ink-muted">{e.meeting.theme}</p>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">{e.counts.tickets}</Td>
                    <Td className="text-right tabular-nums">
                      <span className={e.counts.notPaid ? 'text-critical' : undefined}>
                        {e.counts.notPaid}
                      </span>
                    </Td>
                    <Td className="hidden whitespace-nowrap text-right tabular-nums sm:table-cell">
                      {formatMoney(e.totals.paidMinor)} / {formatMoney(e.totals.dueMinor)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={20} total={events.data.meta.total} onPage={setPage} />
          </>
        )}
      </Card>

      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Open ticket sales"
        description="Creates a Standard ticket at the price below. You can add other ticket types afterwards."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPriceErr(undefined);
            try {
              create.mutate(toMinor(form.price));
            } catch {
              setPriceErr('Enter an amount like 150 or 150.00');
            }
          }}
        >
          <Field label="Breakfast meeting" htmlFor="b-meeting">
            <Select
              id="b-meeting"
              required
              value={form.meetingId}
              onChange={(e) => setForm({ ...form, meetingId: e.target.value })}
            >
              <option value="" disabled>
                {meetings.isLoading ? 'Loading…' : 'Choose a breakfast meeting'}
              </option>
              {candidates.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatDate(m.meetingDate)}
                  {m.theme ? ` · ${m.theme}` : ''}
                </option>
              ))}
            </Select>
          </Field>
          {meetings.data && !candidates.length && (
            <p className="text-sm text-ink-muted">
              No breakfast meeting without ticket sales. Schedule one under Meetings first.
            </p>
          )}
          <Field label="Standard ticket price (GH₵)" htmlFor="b-price" error={priceErr}>
            <Input
              id="b-price"
              inputMode="decimal"
              required
              value={form.price}
              onChange={(e) => setForm({ ...form, price: e.target.value })}
            />
          </Field>
          <ErrorNote error={create.error} />
          <Button
            type="submit"
            className="w-full"
            loading={create.isPending}
            disabled={!form.meetingId}
          >
            Open ticket sales
          </Button>
        </form>
      </Dialog>
    </>
  );
}
