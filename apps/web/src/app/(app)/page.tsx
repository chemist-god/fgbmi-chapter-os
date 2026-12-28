'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import {
  FOLLOW_UP_STATUS_LABELS,
  TASK_STATUS_LABELS,
  TICKET_STATUS_LABELS,
  type AttendanceWidget,
  type BreakfastWidget,
  type DuesWidget,
  type ExecutiveDashboard,
  type FinanceDashboard,
  type FinanceWidget,
  type FollowUpStatus,
  type FollowUpsWidget,
  type MemberDashboard,
  type MembersWidget,
  type MembershipDashboard,
  type TaskStatus,
  type TasksWidget,
} from '@chapter-os/shared';
import { api } from '@/lib/api';
import { formatDate, formatMoney, formatPhone, fullName, MEETING_LABEL } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  PageHeader,
  Skeleton,
  Table,
  Td,
  Th,
} from '@/components/ui';

// Charts are loaded on demand to keep the first page light on mobile data.
const AttendanceTrendChart = dynamic(
  () => import('@/components/charts').then((m) => m.AttendanceTrendChart),
  { ssr: false, loading: () => <Skeleton className="m-4 h-60" /> },
);

type View = 'executive' | 'membership' | 'finance' | 'me';

function Stat({
  label,
  value,
  sub,
  money,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  /** An amount: full width on phones, where half a row is too narrow for one. */
  money?: boolean;
}) {
  return (
    <Card className={money ? 'col-span-2 p-4 sm:col-span-1' : 'p-4'}>
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink sm:text-3xl">{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-muted">{sub}</p>}
    </Card>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>;
}

function Loading() {
  return (
    <div className="space-y-5">
      <Grid>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </Grid>
      <Skeleton className="h-72" />
    </div>
  );
}

function RecordedNote({ note }: { note: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm">
      <Info className="mt-0.5 h-4 w-4 shrink-0" /> {note}
    </p>
  );
}

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';

// ---------- widgets ----------

function MemberStats({ w }: { w: MembersWidget }) {
  return (
    <>
      <Stat
        label="Active members"
        value={w.byStatus.active}
        sub={`${w.byStatus.pending} pending · ${w.byStatus.inactive} inactive`}
      />
      <Stat label="Joined this month" value={w.joinedThisMonth} />
    </>
  );
}

function DuesStats({ w, currency }: { w: DuesWidget; currency: string }) {
  return (
    <>
      <Stat
        label="Dues collected"
        value={pct(w.paidMinor, w.dueMinor)}
        sub={`${formatMoney(w.paidMinor, currency)} of ${formatMoney(w.dueMinor, currency)} owed so far`}
      />
      <Stat
        money
        label="Dues outstanding"
        value={formatMoney(w.outstandingMinor, currency)}
        sub={`${w.outstandingCount} unpaid or part-paid · ${w.pendingVerificationCount} awaiting verification`}
      />
    </>
  );
}

function AttendanceStats({ w }: { w: AttendanceWidget }) {
  const last = w.lastMonday;
  const prev = w.previousMonday;
  const delta = last && prev ? last.members - prev.members : null;
  return (
    <>
      <Stat
        label="Last Monday attendance"
        value={last?.members ?? '—'}
        sub={
          last &&
          `${formatDate(last.date)} · ${pct(last.members, w.activeMembers)} of active${delta !== null ? ` · ${delta >= 0 ? '+' : ''}${delta} vs previous` : ''}`
        }
      />
      <Stat
        label={`Absent ${w.absentees.consecutive} Mondays running`}
        value={w.absentees.count}
        sub="Need a follow-up call"
      />
    </>
  );
}

function AttendanceSection({ w }: { w: AttendanceWidget }) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 lg:items-start">
      <Card className="lg:col-span-2">
        <CardHeader
          title="Attendance trend"
          description="Members present per meeting, last 6 months"
        />
        {w.trend.length ? (
          <AttendanceTrendChart data={w.trend} />
        ) : (
          <EmptyState title="No meetings in the last 6 months" />
        )}
      </Card>
      <Card>
        <CardHeader
          title="Needs follow-up"
          description={`Active members who missed the last ${w.absentees.consecutive} Mondays`}
          action={
            <Link href="/attendance" className="text-sm font-medium text-brand-600 hover:underline">
              See all{' '}
              {w.absentees.count > w.absentees.members.length ? `(${w.absentees.count})` : ''}
            </Link>
          }
        />
        {w.absentees.members.length ? (
          <ul className="divide-y divide-line">
            {w.absentees.members.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <Link
                    href={`/members/${m.id}`}
                    className="block truncate text-sm font-medium hover:underline"
                  >
                    {fullName(m)}
                  </Link>
                  <p className="text-xs text-ink-muted">Last seen {formatDate(m.lastAttended)}</p>
                </div>
                {m.phone && (
                  <a
                    href={`tel:${m.phone}`}
                    className="shrink-0 text-sm font-medium text-brand-600"
                  >
                    {formatPhone(m.phone)}
                  </a>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Everyone has been coming" />
        )}
      </Card>
    </div>
  );
}

function CountList<K extends string>({
  counts,
  labels,
}: {
  counts: Record<K, number>;
  labels: Record<K, string>;
}) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-4 pb-4 text-sm">
      {(Object.keys(counts) as K[]).map((k) => (
        <div key={k} className="flex justify-between">
          <dt className="text-ink-muted">{labels[k]}</dt>
          <dd className="tabular-nums">{counts[k]}</dd>
        </div>
      ))}
    </dl>
  );
}

function BreakfastCard({ w, currency }: { w: BreakfastWidget; currency: string }) {
  return (
    <Card>
      <CardHeader
        title="Next breakfast"
        action={
          w.next && (
            <Link
              href={`/breakfast/${w.next.meetingId}`}
              className="text-sm font-medium text-brand-600 hover:underline"
            >
              Open
            </Link>
          )
        }
      />
      {w.next ? (
        <div className="space-y-1 px-4 pb-4 text-sm">
          <p className="font-medium">
            {formatDate(w.next.date)}
            {w.next.theme && ` · ${w.next.theme}`}
          </p>
          <p>
            {w.next.registered} registered · {w.next.paid} paid in full
          </p>
          <p className="text-ink-muted">
            {formatMoney(w.next.paidMinor, currency)} recorded of{' '}
            {formatMoney(w.next.dueMinor, currency)}
          </p>
        </div>
      ) : (
        <EmptyState title="No breakfast scheduled" />
      )}
      {w.outstandingCount > 0 && (
        <p className="border-t border-line px-4 py-2 text-xs text-ink-muted">
          {w.outstandingCount} upcoming tickets unpaid or part-paid ·{' '}
          {formatMoney(w.outstandingMinor, currency)} outstanding
        </p>
      )}
    </Card>
  );
}

function FollowUpsCard({ w }: { w: FollowUpsWidget }) {
  return (
    <Card>
      <CardHeader
        title="Follow-ups"
        description={`${w.overdue} overdue · ${w.closedThisMonth} closed this month`}
        action={
          <Link href="/follow-ups" className="text-sm font-medium text-brand-600 hover:underline">
            Open
          </Link>
        }
      />
      <CountList<FollowUpStatus> counts={w.open} labels={FOLLOW_UP_STATUS_LABELS} />
    </Card>
  );
}

function TasksCard({ w }: { w: TasksWidget }) {
  return (
    <Card>
      <CardHeader
        title="Tasks"
        description={`${w.overdue} overdue · ${w.completedThisMonth} completed this month`}
        action={
          <Link href="/tasks" className="text-sm font-medium text-brand-600 hover:underline">
            Open
          </Link>
        }
      />
      <CountList<TaskStatus> counts={w.byStatus} labels={TASK_STATUS_LABELS} />
    </Card>
  );
}

function FinanceStats({ w, currency }: { w: FinanceWidget; currency: string }) {
  return (
    <>
      <Stat
        money
        label="Recorded income this month"
        value={formatMoney(w.monthToDate.incomeMinor, currency)}
        sub={`Year to date ${formatMoney(w.yearToDate.incomeMinor, currency)}`}
      />
      <Stat
        money
        label="Recorded expenses this month"
        value={formatMoney(w.monthToDate.expenseMinor, currency)}
        sub={`Year to date ${formatMoney(w.yearToDate.expenseMinor, currency)}`}
      />
      <Stat
        money
        label="Net recorded this month"
        value={formatMoney(w.monthToDate.netMinor, currency)}
        sub={`Year to date ${formatMoney(w.yearToDate.netMinor, currency)}`}
      />
      <Stat
        label="Entries awaiting verification"
        value={w.unverifiedCount}
        sub={`Dues ${formatMoney(w.receiptsThisMonth.duesMinor, currency)} · tickets ${formatMoney(w.receiptsThisMonth.ticketsMinor, currency)} recorded this month`}
      />
    </>
  );
}

function TotalsTable({
  rows,
  currency,
  label,
}: {
  rows: FinanceDashboard['byMonth'];
  currency: string;
  label: string;
}) {
  if (!rows.length) return <EmptyState title="Nothing recorded yet" />;
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <Th>{label}</Th>
            <Th className="text-right">Income</Th>
            <Th className="text-right">Expenses</Th>
            <Th className="text-right">Net</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.key}-${r.direction ?? ''}`}>
              <Td>{r.label}</Td>
              <Td className="text-right tabular-nums">{formatMoney(r.incomeMinor, currency)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(r.expenseMinor, currency)}</Td>
              <Td className="text-right tabular-nums">{formatMoney(r.netMinor, currency)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

// ---------- dashboards ----------

function ExecutiveView({ d }: { d: ExecutiveDashboard }) {
  const cur = d.currency;
  return (
    <div className="space-y-5">
      <Grid>
        {d.members && <MemberStats w={d.members} />}
        {d.attendance && <AttendanceStats w={d.attendance} />}
        {d.dues && <DuesStats w={d.dues} currency={cur} />}
      </Grid>
      {d.finance && (
        <div className="space-y-3">
          <RecordedNote note={d.finance.note} />
          <Grid>
            <FinanceStats w={d.finance} currency={cur} />
          </Grid>
        </div>
      )}
      {d.attendance && <AttendanceSection w={d.attendance} />}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3 lg:items-start">
        {d.breakfast && <BreakfastCard w={d.breakfast} currency={cur} />}
        {d.followUps && <FollowUpsCard w={d.followUps} />}
        {d.tasks && <TasksCard w={d.tasks} />}
      </div>
    </div>
  );
}

function MembershipView({ d }: { d: MembershipDashboard }) {
  return (
    <div className="space-y-5">
      <Grid>
        <MemberStats w={d.members} />
        {d.attendance && <AttendanceStats w={d.attendance} />}
        {d.dues && <DuesStats w={d.dues} currency={d.currency} />}
      </Grid>
      {d.attendance && <AttendanceSection w={d.attendance} />}
      {d.followUps && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <FollowUpsCard w={d.followUps} />
        </div>
      )}
    </div>
  );
}

function FinanceView({ d }: { d: FinanceDashboard }) {
  const cur = d.currency;
  return (
    <div className="space-y-5">
      <RecordedNote note={d.finance.note} />
      <Grid>
        <FinanceStats w={d.finance} currency={cur} />
      </Grid>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
        <Card>
          <CardHeader title="By month" description="Last 12 months, recorded entries" />
          <TotalsTable rows={d.byMonth} currency={cur} label="Month" />
        </Card>
        <Card>
          <CardHeader title="By category" description="This year, recorded entries" />
          <TotalsTable rows={d.byCategory} currency={cur} label="Category" />
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:items-start">
        {d.dues && (
          <Grid>
            <DuesStats w={d.dues} currency={cur} />
          </Grid>
        )}
        {d.breakfast && <BreakfastCard w={d.breakfast} currency={cur} />}
      </div>
    </div>
  );
}

function MeView({ d }: { d: MemberDashboard }) {
  if (!d.member)
    return (
      <Card className="p-6">
        <p className="text-ink">Your login is not linked to a member record.</p>
      </Card>
    );
  return (
    <div className="space-y-5">
      <Grid>
        {d.dues && (
          <Stat
            label="My dues outstanding"
            value={formatMoney(d.dues.outstandingMinor, d.currency)}
            sub={d.dues.outstandingCount ? `${d.dues.outstandingCount} period(s)` : 'All settled'}
          />
        )}
        {d.attendance && (
          <Stat
            label="Recent Mondays attended"
            value={`${d.attendance.attended} of ${d.attendance.mondaysHeld}`}
          />
        )}
        <Stat label="My open tasks" value={d.tasks.open} sub={`${d.tasks.overdue} overdue`} />
        <Stat
          label="My follow-ups"
          value={d.followUps.open}
          sub={`${d.followUps.overdue} overdue`}
        />
      </Grid>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:items-start">
        <Card>
          <CardHeader title="Coming up" />
          {d.upcoming.length ? (
            <ul className="divide-y divide-line">
              {d.upcoming.map((m) => (
                <li key={m.meetingId} className="px-4 py-2.5 text-sm">
                  <span className="font-medium">{formatDate(m.date)}</span> ·{' '}
                  {MEETING_LABEL[m.type] ?? m.type}
                  {m.theme && <span className="text-ink-muted"> · {m.theme}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing scheduled yet" />
          )}
        </Card>
        <Card>
          <CardHeader title="My breakfast tickets" />
          {d.tickets.length ? (
            <ul className="divide-y divide-line">
              {d.tickets.map((t) => (
                <li key={t.meetingId} className="flex justify-between px-4 py-2.5 text-sm">
                  <span>{formatDate(t.date)}</span>
                  <span className="text-ink-muted">
                    {TICKET_STATUS_LABELS[t.status]} · {formatMoney(t.paidMinor, d.currency)} of{' '}
                    {formatMoney(t.dueMinor, d.currency)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No upcoming tickets" />
          )}
        </Card>
      </div>
      <Card>
        <CardHeader
          title="Announcements"
          action={
            <Link
              href="/announcements"
              className="text-sm font-medium text-brand-600 hover:underline"
            >
              See all
            </Link>
          }
        />
        {d.announcements.length ? (
          <ul className="divide-y divide-line">
            {d.announcements.map((a) => (
              <li key={a.id} className="px-4 py-3">
                <p className="text-sm font-medium">{a.title}</p>
                <p className="text-xs text-ink-muted">{formatDate(a.publishAt)}</p>
                <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-sm">
                  {a.body}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No announcements" />
        )}
      </Card>
      <Button asChild variant="secondary">
        <Link href="/me">My profile and card</Link>
      </Button>
    </div>
  );
}

const TABS: [View, string][] = [
  ['executive', 'Chapter'],
  ['membership', 'Membership'],
  ['finance', 'Finance'],
  ['me', 'Mine'],
];

export default function OverviewPage() {
  const { data: me } = useMe();
  const can = useCan();
  const allowed: Record<View, boolean> = {
    executive: can('dashboard.executive'),
    membership: can('dashboard.membership'),
    finance: can('dashboard.finance'),
    me: true,
  };
  const tabs = TABS.filter(([v]) => allowed[v]);
  const [chosen, setChosen] = useState<View | null>(null);
  const view: View = chosen && allowed[chosen] ? chosen : tabs[0][0];

  const q = useQuery({
    queryKey: ['dashboard', view],
    queryFn: () =>
      api<ExecutiveDashboard | MembershipDashboard | FinanceDashboard | MemberDashboard>(
        `/dashboards/${view}`,
      ),
  });

  return (
    <>
      <PageHeader
        title={`Welcome${me?.member ? `, ${me.member.firstName}` : ''}`}
        description={me?.tenant?.name}
        actions={
          can('attendance.record') && (
            <Button asChild>
              <Link href="/check-in">Open door check-in</Link>
            </Button>
          )
        }
      />
      {tabs.length > 1 && (
        <div className="mb-4 flex w-fit rounded-lg border border-line p-0.5 text-sm" role="tablist">
          {tabs.map(([v, label]) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              className={`rounded-md px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'text-ink-muted'}`}
              onClick={() => setChosen(v)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : !q.data ? null : view === 'executive' ? (
        <ExecutiveView d={q.data as ExecutiveDashboard} />
      ) : view === 'membership' ? (
        <MembershipView d={q.data as MembershipDashboard} />
      ) : view === 'finance' ? (
        <FinanceView d={q.data as FinanceDashboard} />
      ) : (
        <MeView d={q.data as MemberDashboard} />
      )}
    </>
  );
}
