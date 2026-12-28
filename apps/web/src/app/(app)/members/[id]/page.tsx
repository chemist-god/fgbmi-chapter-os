'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { use, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Copy, CreditCard, KeyRound, Pencil, RefreshCw } from 'lucide-react';
import type {
  CardRow,
  HeatmapDay,
  MemberDetail,
  MemberStatusHistoryRow,
  PaymentRow,
  SubscriptionRow,
} from '@chapter-os/shared';
import { api } from '@/lib/api';
import { formatDate, formatMoney, formatPhone, fullName } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import { MemberForm } from '@/components/member-form';
import { MemberPhoto } from '@/components/member-photo';
import { duesTarget, PaymentDialog } from '@/components/payment-dialog';
import { StatusDialog } from '@/components/status-dialog';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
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

type SubWithPayments = SubscriptionRow & { payments: PaymentRow[] };
type HistoryEntry = {
  id: string;
  action: string;
  at: string;
  by: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-ink">{children || '—'}</dd>
    </div>
  );
}

export default function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const [paying, setPaying] = useState<SubscriptionRow | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  const member = useQuery({
    queryKey: ['member', id],
    queryFn: () => api<MemberDetail>(`/members/${id}`),
  });
  const cards = useQuery({
    queryKey: ['cards', id],
    queryFn: () => api<CardRow[]>(`/members/${id}/cards`),
    enabled: can('cards.read'),
  });
  const subs = useQuery({
    queryKey: ['member-subs', id],
    queryFn: () => api<SubWithPayments[]>(`/members/${id}/subscriptions`),
    enabled: can('subscriptions.read'),
  });
  const heatmap = useQuery({
    queryKey: ['heatmap', id],
    queryFn: () => api<HeatmapDay[]>(`/members/${id}/attendance/heatmap`),
    enabled: can('attendance.read'),
  });
  const history = useQuery({
    queryKey: ['member-history', id],
    queryFn: () => api<HistoryEntry[]>(`/members/${id}/history`),
    enabled: can('members.update'),
  });

  const statusHistory = useQuery({
    queryKey: ['member-status-history', id],
    queryFn: () => api<MemberStatusHistoryRow[]>(`/members/${id}/status-history`),
    enabled: can('members.update'),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['member', id] });
    qc.invalidateQueries({ queryKey: ['member-history', id] });
    qc.invalidateQueries({ queryKey: ['members'] });
  };

  const cardAction = useMutation({
    mutationFn: ({
      cardId,
      action,
    }: {
      cardId?: string;
      action: 'create' | 'issue' | 'mark_lost' | 'revoke' | 'replace_lost' | 'replace_damaged';
    }) =>
      action === 'create'
        ? api(`/members/${id}/cards`, { method: 'POST' })
        : action === 'replace_lost' || action === 'replace_damaged'
          ? api(`/cards/${cardId}/replace`, {
              method: 'POST',
              body: { reason: action === 'replace_lost' ? 'lost' : 'damaged' },
            })
          : api(`/cards/${cardId}`, { method: 'PATCH', body: { action } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cards', id] }),
  });

  const verifyPayment = useMutation({
    mutationFn: (paymentId: string) =>
      api(`/subscription-payments/${paymentId}/verify`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['member-subs', id] }),
  });

  const invite = useMutation({
    mutationFn: (purpose: 'invite' | 'reset') =>
      api<{ link: string }>('/auth/invitations', {
        method: 'POST',
        body: { memberId: id, purpose },
      }),
    onSuccess: (r) => setInviteLink(r.link),
  });

  if (member.isLoading) return <Skeleton className="h-96" />;
  if (member.error || !member.data)
    return <ErrorNote error={member.error ?? new Error('Member not found')} />;
  const m = member.data;

  return (
    <div className="space-y-5">
      <Link
        href="/members"
        className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> Members
      </Link>

      <Card>
        <CardHeader
          title={
            <span className="flex flex-wrap items-center gap-2">
              {fullName(m)} <StatusBadge status={m.status} />
            </span>
          }
          description={`${m.memberNumber}${m.joinDate ? ` · joined ${formatDate(m.joinDate)}` : ''}`}
          action={
            !editing && (
              <div className="flex flex-wrap gap-2">
                {can('members.change_status') && (
                  <Button variant="secondary" size="sm" onClick={() => setChangingStatus(true)}>
                    <RefreshCw className="h-4 w-4" /> Change status
                  </Button>
                )}
                {can('members.update') && (
                  <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
                    <Pencil className="h-4 w-4" /> Edit
                  </Button>
                )}
              </div>
            )
          }
        />
        <div className="p-4 sm:p-5">
          {editing ? (
            <MemberForm
              initial={m}
              submitLabel="Save changes"
              onCancel={() => setEditing(false)}
              onSubmit={async (values) => {
                await api(`/members/${id}`, { method: 'PATCH', body: values });
                setEditing(false);
                refresh();
              }}
            />
          ) : (
            <div className="flex flex-col gap-5 sm:flex-row">
              {'photoUrl' in m && <MemberPhoto member={m} canEdit={can('members.update')} />}
              <dl className="grid flex-1 grid-cols-2 gap-4 sm:grid-cols-4">
                <Detail label="Phone">
                  {m.phone ? (
                    <a className="text-brand-600" href={`tel:${m.phone}`}>
                      {formatPhone(m.phone)}
                    </a>
                  ) : null}
                </Detail>
                <Detail label="Profession">{m.profession}</Detail>
                <Detail label="Professional category">{m.professionalCategory}</Detail>
                {'email' in m && <Detail label="Email">{m.email}</Detail>}
                {'employer' in m && <Detail label="Employer">{m.employer}</Detail>}
                {'dob' in m && (
                  <Detail label="Date of birth">{m.dob ? formatDate(m.dob) : null}</Detail>
                )}
                {'gender' in m && <Detail label="Gender">{m.gender}</Detail>}
                {'residentialAddress' in m && (
                  <Detail label="Residential address">{m.residentialAddress}</Detail>
                )}
                <Detail label="Login">{m.hasLogin ? 'Has a login' : 'No login yet'}</Detail>
              </dl>
            </div>
          )}
        </div>
        {can('users.invite') && !editing && (
          <div className="border-t border-line p-4 sm:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={invite.isPending}
                onClick={() => invite.mutate(m.hasLogin ? 'reset' : 'invite')}
              >
                <KeyRound className="h-4 w-4" />{' '}
                {m.hasLogin ? 'Create password-reset link' : 'Create login invitation'}
              </Button>
              <span className="text-xs text-ink-muted">
                Single-use, expires in 72 hours. Share it on WhatsApp.
              </span>
            </div>
            <ErrorNote error={invite.error} />
            {inviteLink && (
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-brand-50 p-2">
                <code className="min-w-0 flex-1 truncate text-xs">{inviteLink}</code>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => navigator.clipboard.writeText(inviteLink)}
                >
                  <Copy className="h-4 w-4" /> Copy
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {can('attendance.read') && (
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
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {can('subscriptions.read') && (
          <Card>
            <CardHeader title="Dues" />
            {subs.isLoading ? (
              <Skeleton className="m-4 h-20" />
            ) : subs.data?.length ? (
              <ul className="divide-y divide-line">
                {subs.data.map((s) => (
                  <li key={s.id} className="space-y-2 px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium">{s.plan.name}</p>
                        <p className="text-xs text-ink-muted">
                          {formatDate(s.periodStart)} – {formatDate(s.periodEnd)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm tabular-nums">
                          {formatMoney(s.amountPaidMinor)} / {formatMoney(s.amountDueMinor)}
                        </span>
                        <DuesStatusBadge status={s.status} />
                      </div>
                    </div>
                    {s.payments.length > 0 && (
                      <ul className="space-y-1 text-xs text-ink-muted">
                        {s.payments.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center gap-2">
                            <span className={p.voidedAt ? 'line-through' : ''}>
                              {formatDate(p.paidAt)} · {formatMoney(p.amountMinor)} ·{' '}
                              {p.method.replace('_', ' ')}
                              {p.reference ? ` · ${p.reference}` : ''}
                              {p.voidedAt && ` (voided: ${p.voidReason})`}
                            </span>
                            {!p.voidedAt &&
                              (p.verifiedAt ? (
                                <span className="text-good">verified</span>
                              ) : can('subscription_payments.verify') &&
                                p.recordedBy !== me.data?.user.id ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  loading={verifyPayment.isPending}
                                  onClick={() => verifyPayment.mutate(p.id)}
                                >
                                  Verify
                                </Button>
                              ) : (
                                <span>not verified</span>
                              ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {can('subscription_payments.record') &&
                      s.status !== 'waived' &&
                      s.amountPaidMinor < s.amountDueMinor && (
                        <Button size="sm" variant="secondary" onClick={() => setPaying(s)}>
                          Record payment
                        </Button>
                      )}
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No dues generated yet" />
            )}
          </Card>
        )}

        {can('cards.read') && (
          <Card>
            <CardHeader
              title="Membership card"
              action={
                can('cards.manage') &&
                !cards.data?.some((c) => c.status === 'pending' || c.status === 'issued') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={cardAction.isPending}
                    onClick={() => cardAction.mutate({ action: 'create' })}
                  >
                    <CreditCard className="h-4 w-4" /> New card
                  </Button>
                )
              }
            />
            <ErrorNote error={cardAction.error} />
            {cards.data?.length ? (
              <ul className="divide-y divide-line">
                {cards.data.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"
                  >
                    <div>
                      <p className="font-mono text-sm">{c.cardNumber}</p>
                      <p className="text-xs text-ink-muted">
                        {c.issuedAt
                          ? `Issued ${formatDate(c.issuedAt)}`
                          : `Created ${formatDate(c.createdAt)}`}
                        {c.printCount > 0 &&
                          ` · printed ${c.printCount}× (last ${formatDate(c.lastPrintedAt)})`}
                        {c.replacesCardId &&
                          ` · replaces ${cards.data?.find((o) => o.id === c.replacesCardId)?.cardNumber ?? 'an earlier card'}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={c.status} />
                      {can('cards.manage') && c.status === 'pending' && (
                        <Button
                          size="sm"
                          onClick={() => cardAction.mutate({ cardId: c.id, action: 'issue' })}
                        >
                          Mark issued
                        </Button>
                      )}
                      {can('cards.manage') && (c.status === 'issued' || c.status === 'pending') && (
                        <>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              if (
                                confirm(
                                  'Replace this card as lost? Its QR code stops working and a new card is created.',
                                )
                              )
                                cardAction.mutate({ cardId: c.id, action: 'replace_lost' });
                            }}
                          >
                            Lost – replace
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              if (
                                confirm(
                                  'Replace this card as damaged? Its QR code stops working and a new card is created.',
                                )
                              )
                                cardAction.mutate({ cardId: c.id, action: 'replace_damaged' });
                            }}
                          >
                            Damaged – replace
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No card yet" />
            )}
          </Card>
        )}
      </div>

      {can('members.update') && (
        <Card>
          <CardHeader
            title="Status history"
            description="Every membership status change, with its reason"
          />
          {statusHistory.isLoading ? (
            <Skeleton className="m-4 h-16" />
          ) : statusHistory.data?.length ? (
            <ul className="divide-y divide-line">
              {statusHistory.data.map((h) => (
                <li key={h.id} className="px-4 py-3 text-sm sm:px-5">
                  <div className="flex flex-wrap items-center gap-2">
                    {h.fromStatus && (
                      <>
                        <StatusBadge status={h.fromStatus} />
                        <span aria-hidden>→</span>
                      </>
                    )}
                    <StatusBadge status={h.toStatus} />
                    <span className="text-ink-muted">
                      from {formatDate(h.effectiveDate)} · {h.changedBy}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">{h.reason}</p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No status changes recorded" />
          )}
        </Card>
      )}

      {can('members.update') && (
        <Card>
          <CardHeader title="Edit history" description="Who changed what, and when" />
          {history.data?.length ? (
            <ul className="divide-y divide-line">
              {history.data.map((h) => (
                <li key={h.id} className="px-4 py-3 text-sm sm:px-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="brand">{h.action.replace('member.', '')}</Badge>
                    <span className="text-ink-muted">
                      {h.by} · {formatDate(h.at, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  {h.action === 'member.update' && h.after && (
                    <ul className="mt-1 text-xs text-ink-muted">
                      {Object.entries(h.after).map(([k, v]) => (
                        <li key={k}>
                          {k}: <span className="line-through">{String(h.before?.[k] ?? '—')}</span>{' '}
                          → <span className="text-ink">{String(v ?? '—')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No history yet" />
          )}
        </Card>
      )}

      <StatusDialog member={m} open={changingStatus} onOpenChange={setChangingStatus} />
      <PaymentDialog
        target={duesTarget(paying)}
        open={!!paying}
        onOpenChange={(o) => !o && setPaying(null)}
      />
    </div>
  );
}
