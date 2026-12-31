'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import {
  SUBSCRIPTION_PERIODS,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUSES,
  toMinor,
  type Paginated,
  type PlanRow,
  type SubscriptionRow,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatMoney, formatPhone, fullName } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import { duesTarget, PaymentDialog } from '@/components/payment-dialog';
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  DuesStatusBadge,
  Table,
  Td,
  Th,
} from '@/components/ui';

type SubList = Paginated<SubscriptionRow> & { totals: Record<string, number> };

export default function SubscriptionsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const [planId, setPlanId] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState<SubscriptionRow | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [genOpen, setGenOpen] = useState(false);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status, planId]);

  const plans = useQuery({
    queryKey: ['plans'],
    queryFn: () => api<PlanRow[]>('/subscription-plans'),
  });
  const subs = useQuery({
    queryKey: ['subscriptions', planId, status, q, page],
    queryFn: () =>
      api<SubList>(`/subscriptions${qs({ planId, status, search: q, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });

  const [plan, setPlan] = useState({ name: '', amount: '', period: 'annual' });
  const [planErr, setPlanErr] = useState<string>();
  const createPlan = useMutation({
    mutationFn: (amountMinor: number) =>
      api('/subscription-plans', {
        method: 'POST',
        body: { name: plan.name, amountMinor, period: plan.period },
      }),
    onSuccess: () => {
      setPlanOpen(false);
      qc.invalidateQueries({ queryKey: ['plans'] });
    },
  });

  const [gen, setGen] = useState({ planId: '', periodStart: `${new Date().getFullYear()}-01-01` });
  const generate = useMutation({
    mutationFn: () =>
      api<{ created: number; alreadyExisted: number }>(
        `/subscription-plans/${gen.planId}/generate`,
        {
          method: 'POST',
          body: { periodStart: gen.periodStart },
        },
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['subscriptions'] }),
  });

  const t = subs.data?.totals;
  return (
    <>
      <PageHeader
        title="Dues"
        description="Who has paid, partly paid or not paid. Payments are recorded manually; the app never collects money."
        actions={
          can('subscription_plans.manage') && (
            <>
              <Button variant="secondary" onClick={() => setPlanOpen(true)}>
                <Plus className="h-4 w-4" /> New plan
              </Button>
              <Button
                onClick={() => {
                  setGen((g) => ({
                    ...g,
                    planId: g.planId || plans.data?.find((p) => p.active)?.id || '',
                  }));
                  generate.reset();
                  setGenOpen(true);
                }}
              >
                Generate dues
              </Button>
            </>
          )
        }
      />

      {t && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(['paid', 'partial', 'unpaid'] as const).map((s) => (
            <Card key={s} className={s === 'unpaid' ? 'col-span-2 p-4 sm:col-span-1' : 'p-4'}>
              <p className="text-sm text-ink-muted">{SUBSCRIPTION_STATUS_LABELS[s]}</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{t[s] ?? 0}</p>
              {s === 'unpaid' && (t.pending_verification ?? 0) > 0 && (
                <p className="text-xs text-warning">
                  + {t.pending_verification} pending verification
                </p>
              )}
            </Card>
          ))}
          {/* Full width on phones: a money total can be wider than half of a 360 px screen. */}
          <Card className="col-span-2 p-4 sm:col-span-1">
            <p className="text-sm text-ink-muted">Recorded</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(t.paidMinor)}</p>
            <p className="text-xs text-ink-muted">
              of {formatMoney(t.dueMinor)} due · {formatMoney(t.verifiedMinor ?? 0)} verified
            </p>
          </Card>
        </div>
      )}

      <Card>
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <Input
              className="pl-9"
              placeholder="Search member"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search member"
            />
          </div>
          <Select value={planId} onChange={(e) => setPlanId(e.target.value)} aria-label="Plan">
            <option value="">All plans</option>
            {plans.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({formatMoney(p.amountMinor)}/{p.period === 'annual' ? 'yr' : 'mo'})
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All statuses</option>
            {SUBSCRIPTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {SUBSCRIPTION_STATUS_LABELS[s]}
              </option>
            ))}
          </Select>
        </div>
        <ErrorNote error={subs.error} />
        {subs.isLoading ? (
          <Skeleton className="m-4 h-64" />
        ) : !subs.data?.data.length ? (
          <EmptyState title="No dues yet">
            {can('subscription_plans.manage')
              ? 'Create a plan, then generate dues for a period.'
              : 'Finance has not generated dues yet.'}
          </EmptyState>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Member</Th>
                  <Th className="hidden md:table-cell">Period</Th>
                  <Th className="text-right">Paid / due</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {subs.data.data.map((s) => (
                  <tr key={s.id}>
                    <Td>
                      <p className="font-medium">{fullName(s.member)}</p>
                      <p className="text-xs text-ink-muted">
                        {s.member.memberNumber} · {formatPhone(s.member.phone)}
                      </p>
                    </Td>
                    <Td className="hidden whitespace-nowrap text-ink-muted md:table-cell">
                      {s.plan.name}
                      <span className="block text-xs">{s.periodStart.slice(0, 4)}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">
                      {formatMoney(s.amountPaidMinor)} / {formatMoney(s.amountDueMinor)}
                    </Td>
                    <Td>
                      <DuesStatusBadge status={s.status} />
                    </Td>
                    <Td className="text-right">
                      {can('subscription_payments.record') &&
                        s.status !== 'waived' &&
                        s.amountPaidMinor < s.amountDueMinor && (
                          <Button size="sm" variant="secondary" onClick={() => setPaying(s)}>
                            Record payment
                          </Button>
                        )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={25} total={subs.data.meta.total} onPage={setPage} />
          </>
        )}
      </Card>

      {plans.data && plans.data.length > 0 && (
        <Card className="mt-5">
          <CardHeader
            title="Plans"
            description="Amounts are placeholders until Finance confirms the real tiers."
          />
          <ul className="divide-y divide-line">
            {plans.data.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between px-4 py-3 text-sm sm:px-5"
              >
                <span>{p.name}</span>
                <span className="tabular-nums text-ink-muted">
                  {formatMoney(p.amountMinor)} / {p.period} {p.active ? '' : '(inactive)'}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <PaymentDialog
        target={duesTarget(paying)}
        open={!!paying}
        onOpenChange={(o) => !o && setPaying(null)}
      />

      <Dialog open={planOpen} onOpenChange={setPlanOpen} title="New subscription plan">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPlanErr(undefined);
            try {
              createPlan.mutate(toMinor(plan.amount));
            } catch {
              setPlanErr('Enter an amount like 240 or 240.00');
            }
          }}
        >
          <Field label="Name" htmlFor="p-name">
            <Input
              id="p-name"
              required
              minLength={2}
              value={plan.name}
              onChange={(e) => setPlan({ ...plan, name: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (GH₵)" htmlFor="p-amount" error={planErr}>
              <Input
                id="p-amount"
                inputMode="decimal"
                required
                value={plan.amount}
                onChange={(e) => setPlan({ ...plan, amount: e.target.value })}
              />
            </Field>
            <Field label="Period" htmlFor="p-period">
              <Select
                id="p-period"
                value={plan.period}
                onChange={(e) => setPlan({ ...plan, period: e.target.value })}
              >
                {SUBSCRIPTION_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {p === 'annual' ? 'Annual' : 'Monthly'}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <ErrorNote error={createPlan.error} />
          <Button type="submit" className="w-full" loading={createPlan.isPending}>
            Create plan
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={genOpen}
        onOpenChange={setGenOpen}
        title="Generate dues"
        description="Creates one subscription for every active member for the period. Members who already have one are skipped."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            generate.mutate();
          }}
        >
          <Field label="Plan" htmlFor="g-plan">
            <Select
              id="g-plan"
              required
              value={gen.planId}
              onChange={(e) => setGen({ ...gen, planId: e.target.value })}
            >
              <option value="" disabled>
                Choose a plan
              </option>
              {plans.data
                ?.filter((p) => p.active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Period starts" htmlFor="g-start">
            <Input
              id="g-start"
              type="date"
              required
              value={gen.periodStart}
              onChange={(e) => setGen({ ...gen, periodStart: e.target.value })}
            />
          </Field>
          <ErrorNote error={generate.error} />
          {generate.data && (
            <p className="rounded-lg bg-good-soft px-3 py-2 text-sm text-good" role="status">
              Created {generate.data.created} ({generate.data.alreadyExisted} already had dues for
              this period).
            </p>
          )}
          <Button
            type="submit"
            className="w-full"
            loading={generate.isPending}
            disabled={!gen.planId}
          >
            Generate
          </Button>
        </form>
      </Dialog>
    </>
  );
}
