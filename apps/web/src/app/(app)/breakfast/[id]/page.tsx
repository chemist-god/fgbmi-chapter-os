'use client';

import Link from 'next/link';
import { use, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Phone, Plus, Search } from 'lucide-react';
import {
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
  toMinor,
  type BreakfastEventRow,
  type MemberBasic,
  type Paginated,
  type PaymentRow,
  type TicketRow,
  type TicketTypeRow,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatMoney, formatPhone, fullName } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan, useMe } from '@/lib/session';
import { PaymentDialog, type PaymentTarget } from '@/components/payment-dialog';
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
  TicketStatusBadge,
} from '@/components/ui';

const ticketTarget = (eventId: string, t: TicketRow | null): PaymentTarget | null =>
  t && {
    url: `/breakfast-registrations/${t.id}/payments`,
    description: `${fullName(t.member)} · ${t.ticketType.name} ticket`,
    outstandingMinor: Math.max(0, t.amountDueMinor - t.amountPaidMinor),
    invalidate: [['breakfast', eventId], ['breakfast-ticket', t.id], ['breakfast-events']],
  };

export default function BreakfastEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const can = useCan();
  const [view, setView] = useState<'all' | 'unpaid'>('unpaid');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const q = useDebounced(search);
  const [paying, setPaying] = useState<TicketRow | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);

  const event = useQuery({
    queryKey: ['breakfast', id, 'event'],
    queryFn: () => api<BreakfastEventRow>(`/breakfast-meetings/${id}`),
  });
  const tickets = useQuery({
    queryKey: ['breakfast', id, view, status, q],
    queryFn: () =>
      view === 'unpaid'
        ? api<TicketRow[]>(`/breakfast-meetings/${id}/unpaid`)
        : api<TicketRow[]>(`/breakfast-meetings/${id}/registrations${qs({ status, search: q })}`),
  });

  if (event.isLoading) return <Skeleton className="h-96" />;
  if (event.error || !event.data)
    return <ErrorNote error={event.error ?? new Error('Breakfast not found')} />;
  const e = event.data;
  const salesClosed = !!e.salesCloseAt && new Date(e.salesCloseAt) <= new Date();

  return (
    <div className="space-y-5">
      <Link
        href="/breakfast"
        className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> Breakfast
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            Breakfast · {formatDate(e.meeting.meetingDate)}
          </h1>
          <p className="text-sm text-ink-muted">
            {[e.meeting.theme, e.meeting.speakerName, e.meeting.venue].filter(Boolean).join(' · ')}
            {salesClosed && ' · Ticket sales closed'}
          </p>
        </div>
        {can('breakfast.manage') && (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setTypesOpen(true)}>
              Ticket types
            </Button>
            <Button onClick={() => setRegisterOpen(true)} disabled={salesClosed}>
              <Plus className="h-4 w-4" /> Register member
            </Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Tickets" value={e.counts.tickets} />
        <Stat label="Paid" value={e.counts.paid} />
        <Stat label="Not yet paid" value={e.counts.notPaid} tone="critical" />
        <Card className="col-span-2 p-4 sm:col-span-1">
          <p className="text-sm text-ink-muted">Recorded</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {formatMoney(e.totals.paidMinor)}
          </p>
          <p className="text-xs text-ink-muted">
            of {formatMoney(e.totals.dueMinor)} due · {formatMoney(e.totals.verifiedMinor)} verified
          </p>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <div className="flex rounded-lg border border-line p-0.5 text-sm" role="tablist">
            {(
              [
                ['unpaid', 'Not yet paid'],
                ['all', 'All tickets'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                className={`rounded-md px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'text-ink-muted'}`}
                onClick={() => setView(v)}
              >
                {label}
              </button>
            ))}
          </div>
          {view === 'all' && (
            <>
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                <Input
                  className="pl-9"
                  placeholder="Search member"
                  aria-label="Search member"
                  value={search}
                  onChange={(ev) => setSearch(ev.target.value)}
                />
              </div>
              <Select
                value={status}
                onChange={(ev) => setStatus(ev.target.value)}
                aria-label="Status"
                className="w-auto"
              >
                <option value="">All statuses</option>
                {TICKET_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TICKET_STATUS_LABELS[s]}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>
        <ErrorNote error={tickets.error} />
        {tickets.isLoading ? (
          <Skeleton className="m-4 h-48" />
        ) : !tickets.data?.length ? (
          <EmptyState title={view === 'unpaid' ? 'Everyone has paid' : 'No tickets yet'}>
            {view === 'unpaid'
              ? 'No registered member has an outstanding balance.'
              : 'Register members to issue tickets.'}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Member</Th>
                <Th className="text-right">{view === 'unpaid' ? 'Outstanding' : 'Paid / due'}</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {tickets.data.map((t) => (
                <tr key={t.id}>
                  <Td>
                    <button
                      className="text-left font-medium hover:underline"
                      onClick={() => setOpened(t.id)}
                    >
                      {fullName(t.member)}
                    </button>
                    <p className="text-xs text-ink-muted">
                      {t.member.memberNumber} · {t.ticketType.name}
                    </p>
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">
                    {view === 'unpaid'
                      ? formatMoney(t.outstandingMinor)
                      : `${formatMoney(t.amountPaidMinor)} / ${formatMoney(t.amountDueMinor)}`}
                  </Td>
                  <Td>
                    <TicketStatusBadge status={t.status} />
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    {t.member.phone && view === 'unpaid' && (
                      <a
                        href={`tel:${t.member.phone}`}
                        className="mr-2 inline-flex h-8 items-center gap-1 rounded-lg border border-line px-3 text-sm hover:bg-canvas"
                        aria-label={`Call ${fullName(t.member)} on ${formatPhone(t.member.phone)}`}
                      >
                        <Phone className="h-4 w-4" />
                        <span className="hidden sm:inline">{formatPhone(t.member.phone)}</span>
                      </a>
                    )}
                    {can('ticket_payments.record') &&
                      t.status !== 'cancelled' &&
                      t.amountPaidMinor < t.amountDueMinor && (
                        <Button size="sm" variant="secondary" onClick={() => setPaying(t)}>
                          Record payment
                        </Button>
                      )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <PaymentDialog
        target={ticketTarget(id, paying)}
        open={!!paying}
        onOpenChange={(o) => !o && setPaying(null)}
      />
      <RegisterDialog
        eventId={id}
        types={e.ticketTypes.filter((t) => t.active)}
        open={registerOpen}
        onOpenChange={setRegisterOpen}
      />
      <TicketTypesDialog
        eventId={id}
        types={e.ticketTypes}
        open={typesOpen}
        onOpenChange={setTypesOpen}
      />
      <TicketDialog eventId={id} ticketId={opened} onClose={() => setOpened(null)} />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'critical' }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p
        className={`mt-1 text-3xl font-semibold tabular-nums ${tone && value ? 'text-critical' : ''}`}
      >
        {value}
      </p>
    </Card>
  );
}

function RegisterDialog({
  eventId,
  types,
  open,
  onOpenChange,
}: {
  eventId: string;
  types: TicketTypeRow[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [typeId, setTypeId] = useState('');
  const [done, setDone] = useState<string[]>([]);
  const q = useDebounced(search, 200);
  const results = useQuery({
    queryKey: ['register-search', q],
    queryFn: () => api<Paginated<MemberBasic>>(`/members${qs({ search: q, pageSize: 8 })}`),
    enabled: open && q.trim().length >= 2,
  });
  const chosenType = types.length === 1 ? types[0].id : typeId;
  const register = useMutation({
    mutationFn: (memberId: string) =>
      api(`/breakfast-meetings/${eventId}/registrations`, {
        method: 'POST',
        body: { memberId, ...(chosenType ? { ticketTypeId: chosenType } : {}) },
      }),
    onSuccess: (_r, memberId) => {
      setDone((d) => [...d, memberId]);
      qc.invalidateQueries({ queryKey: ['breakfast', eventId] });
      qc.invalidateQueries({ queryKey: ['breakfast-events'] });
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setDone([]);
          setSearch('');
          register.reset();
        }
      }}
      title="Register members"
      description="Each member gets one ticket at the ticket type's current price."
    >
      <div className="space-y-4">
        {types.length > 1 && (
          <Field label="Ticket type" htmlFor="r-type">
            <Select id="r-type" value={typeId} onChange={(ev) => setTypeId(ev.target.value)}>
              <option value="" disabled>
                Choose a ticket type
              </option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {formatMoney(t.priceMinor)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Input
          autoFocus
          placeholder="Search by name, number or phone"
          aria-label="Search member"
          value={search}
          onChange={(ev) => setSearch(ev.target.value)}
        />
        <ErrorNote error={register.error} />
        <ul className="divide-y divide-line rounded-lg border border-line">
          {q.trim().length < 2 ? (
            <li className="p-3 text-sm text-ink-muted">Type at least two characters.</li>
          ) : results.isLoading ? (
            <li className="p-3">
              <Skeleton className="h-8" />
            </li>
          ) : !results.data?.data.length ? (
            <li className="p-3 text-sm text-ink-muted">No member matches “{q}”.</li>
          ) : (
            results.data.data.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 p-3">
                <div>
                  <p className="font-medium">{fullName(m)}</p>
                  <p className="text-xs text-ink-muted">
                    {m.memberNumber} · {formatPhone(m.phone)}
                  </p>
                </div>
                {done.includes(m.id) ? (
                  <span className="text-sm text-good">Registered</span>
                ) : (
                  <Button
                    size="sm"
                    disabled={!chosenType || register.isPending}
                    onClick={() => register.mutate(m.id)}
                  >
                    Register
                  </Button>
                )}
              </li>
            ))
          )}
        </ul>
      </div>
    </Dialog>
  );
}

function TicketTypesDialog({
  eventId,
  types,
  open,
  onOpenChange,
}: {
  eventId: string;
  types: TicketTypeRow[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', price: '' });
  const [err, setErr] = useState<string>();
  const refresh = () => qc.invalidateQueries({ queryKey: ['breakfast', eventId] });
  const create = useMutation({
    mutationFn: (priceMinor: number) =>
      api(`/breakfast-meetings/${eventId}/ticket-types`, {
        method: 'POST',
        body: { name: form.name, priceMinor },
      }),
    onSuccess: () => {
      setForm({ name: '', price: '' });
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (t: TicketTypeRow) =>
      api(`/ticket-types/${t.id}`, { method: 'PATCH', body: { active: !t.active } }),
    onSuccess: refresh,
  });

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Ticket types"
      description="A ticket keeps the price it was issued at; changing a price affects new tickets only."
    >
      <ul className="mb-4 divide-y divide-line rounded-lg border border-line">
        {types.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-3 p-3 text-sm">
            <span>
              {t.name} · <span className="tabular-nums">{formatMoney(t.priceMinor)}</span>
              {!t.active && <span className="text-ink-muted"> (inactive)</span>}
            </span>
            <Button
              size="sm"
              variant="ghost"
              loading={toggle.isPending && toggle.variables?.id === t.id}
              onClick={() => toggle.mutate(t)}
            >
              {t.active ? 'Deactivate' : 'Activate'}
            </Button>
          </li>
        ))}
      </ul>
      <ErrorNote error={toggle.error} />
      <form
        className="space-y-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          setErr(undefined);
          try {
            create.mutate(toMinor(form.price));
          } catch {
            setErr('Enter an amount like 150 or 150.00');
          }
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="New type" htmlFor="tt-name">
            <Input
              id="tt-name"
              required
              minLength={2}
              value={form.name}
              onChange={(ev) => setForm({ ...form, name: ev.target.value })}
            />
          </Field>
          <Field label="Price (GH₵)" htmlFor="tt-price" error={err}>
            <Input
              id="tt-price"
              inputMode="decimal"
              required
              value={form.price}
              onChange={(ev) => setForm({ ...form, price: ev.target.value })}
            />
          </Field>
        </div>
        <ErrorNote error={create.error} />
        <Button type="submit" variant="secondary" className="w-full" loading={create.isPending}>
          Add ticket type
        </Button>
      </form>
    </Dialog>
  );
}

function TicketDialog({
  eventId,
  ticketId,
  onClose,
}: {
  eventId: string;
  ticketId: string | null;
  onClose: () => void;
}) {
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const [voiding, setVoiding] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const ticket = useQuery({
    queryKey: ['breakfast-ticket', ticketId],
    queryFn: () =>
      api<TicketRow & { payments: PaymentRow[] }>(`/breakfast-registrations/${ticketId}`),
    enabled: !!ticketId,
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['breakfast-ticket', ticketId] });
    await qc.invalidateQueries({ queryKey: ['breakfast', eventId] });
    await qc.invalidateQueries({ queryKey: ['breakfast-events'] });
  };
  const verify = useMutation({
    mutationFn: (paymentId: string) =>
      api(`/ticket-payments/${paymentId}/verify`, { method: 'POST' }),
    onSuccess: refresh,
  });
  const voidPayment = useMutation({
    mutationFn: (paymentId: string) =>
      api(`/ticket-payments/${paymentId}/void`, { method: 'POST', body: { reason } }),
    onSuccess: async () => {
      setVoiding(null);
      setReason('');
      await refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      api(`/breakfast-registrations/${ticketId}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason },
      }),
    onSuccess: async () => {
      setCancelReason('');
      await refresh();
    },
  });
  const t = ticket.data;
  const livePayments = t?.payments.filter((p) => !p.voidedAt) ?? [];

  return (
    <Dialog
      open={!!ticketId}
      onOpenChange={(o) => !o && onClose()}
      title={t ? fullName(t.member) : 'Ticket'}
      description={t ? `${t.ticketType.name} ticket · ${formatMoney(t.amountDueMinor)}` : undefined}
    >
      {ticket.isLoading || !t ? (
        <Skeleton className="h-32" />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <TicketStatusBadge status={t.status} />
            <span className="text-sm tabular-nums text-ink-muted">
              {formatMoney(t.amountPaidMinor)} recorded · {formatMoney(t.amountVerifiedMinor)}{' '}
              verified
            </span>
          </div>
          {t.cancelReason && <p className="text-sm">Cancelled: {t.cancelReason}</p>}
          <Card>
            <CardHeader title="Payments" />
            {!t.payments.length ? (
              <p className="px-4 pb-4 text-sm text-ink-muted sm:px-5">No payments recorded.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {t.payments.map((p) => (
                  <li key={p.id} className="space-y-2 px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={p.voidedAt ? 'text-ink-muted line-through' : undefined}>
                        {formatMoney(p.amountMinor)} · {p.method.replace('_', ' ')} ·{' '}
                        {formatDate(p.paidAt)}
                        {p.reference ? ` · ${p.reference}` : ''}
                      </span>
                      <span className="flex items-center gap-1 text-xs text-ink-muted">
                        {p.voidedAt ? (
                          <>voided: {p.voidReason}</>
                        ) : (
                          <>
                            {p.verifiedAt ? (
                              <span className="text-good">verified</span>
                            ) : can('ticket_payments.verify') &&
                              p.recordedBy !== me.data?.user.id ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={verify.isPending && verify.variables === p.id}
                                onClick={() => verify.mutate(p.id)}
                              >
                                Verify
                              </Button>
                            ) : (
                              <span>not verified</span>
                            )}
                            {can('ticket_payments.void') && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setVoiding(voiding === p.id ? null : p.id)}
                              >
                                Void
                              </Button>
                            )}
                          </>
                        )}
                      </span>
                    </div>
                    {voiding === p.id && (
                      <form
                        className="flex gap-2"
                        onSubmit={(ev) => {
                          ev.preventDefault();
                          voidPayment.mutate(p.id);
                        }}
                      >
                        <Input
                          required
                          minLength={3}
                          placeholder="Reason, e.g. refunded in cash"
                          aria-label="Reason for voiding"
                          value={reason}
                          onChange={(ev) => setReason(ev.target.value)}
                        />
                        <Button type="submit" variant="danger" loading={voidPayment.isPending}>
                          Void
                        </Button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <ErrorNote error={verify.error ?? voidPayment.error ?? cancel.error} />
          {can('breakfast.manage') && t.status !== 'cancelled' && (
            <form
              className="space-y-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                cancel.mutate();
              }}
            >
              {livePayments.length ? (
                <p className="text-xs text-ink-muted">
                  To cancel a paid ticket, void its payments first (for example as a refund).
                </p>
              ) : (
                <div className="flex gap-2">
                  <Input
                    required
                    minLength={3}
                    placeholder="Reason for cancelling"
                    aria-label="Reason for cancelling"
                    value={cancelReason}
                    onChange={(ev) => setCancelReason(ev.target.value)}
                  />
                  <Button type="submit" variant="danger" loading={cancel.isPending}>
                    Cancel ticket
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>
      )}
    </Dialog>
  );
}
