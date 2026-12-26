'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Phone, Plus } from 'lucide-react';
import {
  FOLLOW_UP_REASON_LABELS,
  FOLLOW_UP_REASONS,
  FOLLOW_UP_STATUS_LABELS,
  FOLLOW_UP_TRANSITIONS,
  type FollowUpAssignee,
  type FollowUpReason,
  type FollowUpRow,
  type FollowUpStatus,
  type FollowUpSuggestion,
  type MemberBasic,
  type Paginated,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatPhone, fullName, todayAccra } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan, useMe } from '@/lib/session';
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
} from '@/components/ui';

type Tab = 'mine' | 'all' | 'suggestions';
type Progress = Exclude<FollowUpStatus, 'pending' | 'assigned'>;

const PROGRESS_LABEL: Record<Progress, string> = {
  in_progress: 'Start',
  completed: 'Done',
  unsuccessful: 'Unsuccessful',
  rescheduled: 'Reschedule',
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

interface Draft {
  memberId: string;
  memberLabel: string;
  reason: FollowUpReason;
  relatedId?: string;
  details: string;
}

export default function FollowUpsPage() {
  const can = useCan();
  const canManage = can('follow_ups.manage');
  const canAll = can('follow_ups.read') || canManage;
  const canMine = can('follow_ups.update_assigned') || canManage;
  const [tab, setTab] = useState<Tab>(canMine ? 'mine' : 'all');
  const [state, setState] = useState<'open' | 'overdue' | 'closed' | ''>('open');
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState<{ row: FollowUpRow; status: Progress } | null>(null);
  const [assigning, setAssigning] = useState<FollowUpRow | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => setPage(1), [tab, state]);
  useEffect(() => {
    if (!canMine && canAll) setTab('all');
  }, [canMine, canAll]);

  const list = useQuery({
    queryKey: ['follow-ups', tab, state, page],
    queryFn: () =>
      api<Paginated<FollowUpRow>>(`/follow-ups${qs({ view: tab, state, page, pageSize: 25 })}`),
    enabled: tab !== 'suggestions',
    placeholderData: keepPreviousData,
  });
  const suggestions = useQuery({
    queryKey: ['follow-up-suggestions'],
    queryFn: () => api<FollowUpSuggestion[]>('/follow-ups/suggestions'),
    enabled: tab === 'suggestions',
  });

  const tabs: [Tab, string, boolean][] = [
    ['mine', 'My calls', canMine],
    ['all', 'All follow-ups', canAll],
    ['suggestions', 'Suggestions', canManage],
  ];

  return (
    <>
      <PageHeader
        title="Follow-ups"
        description="Calls and visits to members: who should make them, by when, and what happened."
        actions={
          canManage && (
            <Button
              onClick={() =>
                setDraft({ memberId: '', memberLabel: '', reason: 'general', details: '' })
              }
            >
              <Plus className="h-4 w-4" /> New follow-up
            </Button>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <div className="flex rounded-lg border border-line p-0.5 text-sm" role="tablist">
            {tabs
              .filter(([, , show]) => show)
              .map(([v, label]) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={tab === v}
                  className={`rounded-md px-3 py-1.5 ${tab === v ? 'bg-brand-600 text-white' : 'text-ink-muted'}`}
                  onClick={() => setTab(v)}
                >
                  {label}
                </button>
              ))}
          </div>
          {tab !== 'suggestions' && (
            <Select
              className="w-auto"
              aria-label="Show"
              value={state}
              onChange={(e) => setState(e.target.value as typeof state)}
            >
              <option value="open">Open</option>
              <option value="overdue">Overdue</option>
              <option value="closed">Closed</option>
              <option value="">All</option>
            </Select>
          )}
        </div>

        {tab === 'suggestions' ? (
          <Suggestions
            query={suggestions}
            onCreate={(s) =>
              setDraft({
                memberId: s.member.id,
                memberLabel: `${fullName(s.member)} · ${s.member.memberNumber}`,
                reason: s.reason,
                relatedId: s.relatedId ?? undefined,
                details: s.summary,
              })
            }
          />
        ) : (
          <>
            <ErrorNote error={list.error} />
            {list.isLoading ? (
              <Skeleton className="m-4 h-48" />
            ) : !list.data?.data.length ? (
              <EmptyState title={tab === 'mine' ? 'No calls for you' : 'No follow-ups'}>
                {tab === 'mine'
                  ? 'Follow-ups assigned to you will appear here.'
                  : 'Nothing matches this filter.'}
              </EmptyState>
            ) : (
              <>
                <ul className="divide-y divide-line">
                  {list.data.data.map((f) => (
                    <FollowUpItem
                      key={f.id}
                      f={f}
                      onProgress={(status) => setActing({ row: f, status })}
                      onAssign={() => setAssigning(f)}
                    />
                  ))}
                </ul>
                <Pagination
                  page={page}
                  pageSize={25}
                  total={list.data.meta.total}
                  onPage={setPage}
                />
              </>
            )}
          </>
        )}
      </Card>

      <ProgressDialog acting={acting} onClose={() => setActing(null)} />
      <AssignDialog row={assigning} onClose={() => setAssigning(null)} />
      <CreateDialog draft={draft} onClose={() => setDraft(null)} />
    </>
  );
}

function FollowUpItem({
  f,
  onProgress,
  onAssign,
}: {
  f: FollowUpRow;
  onProgress: (s: Progress) => void;
  onAssign: () => void;
}) {
  const can = useCan();
  const me = useMe();
  const mine = f.assignee?.id === me.data?.member?.id;
  const canAct = (mine && can('follow_ups.update_assigned')) || f.canReadOutcome;
  const next = FOLLOW_UP_TRANSITIONS[f.status] as Progress[];
  return (
    <li className="space-y-2 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {fullName(f.member)}{' '}
            <span className="text-xs font-normal text-ink-muted">{f.member.memberNumber}</span>
          </p>
          <p className="text-sm text-ink-muted">
            {FOLLOW_UP_REASON_LABELS[f.reason]} ·{' '}
            <span className={f.overdue ? 'font-medium text-critical' : undefined}>
              due {formatDate(f.dueDate)}
              {f.overdue && ' (overdue)'}
            </span>
            {' · '}
            {f.assignee ? fullName(f.assignee) : 'not assigned'}
          </p>
        </div>
        <StatusBadge status={f.status} label={FOLLOW_UP_STATUS_LABELS[f.status]} />
      </div>
      {f.details && <p className="text-sm">{f.details}</p>}
      {f.canReadOutcome ? (
        f.outcomeNote && (
          <p className="rounded-lg bg-canvas px-3 py-2 text-sm">
            <span className="text-ink-muted">Outcome: </span>
            {f.outcomeNote}
          </p>
        )
      ) : (
        <p className="flex items-center gap-1 text-xs text-ink-muted">
          <Lock className="h-3 w-3" /> Outcome notes are visible to the assignee and the team lead
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {f.member.phone && (
          <a
            href={`tel:${f.member.phone}`}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-3 text-sm hover:bg-canvas"
          >
            <Phone className="h-4 w-4" /> {formatPhone(f.member.phone)}
          </a>
        )}
        {canAct &&
          f.assignee &&
          next.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={s === 'completed' ? 'primary' : 'secondary'}
              onClick={() => onProgress(s)}
            >
              {PROGRESS_LABEL[s]}
            </Button>
          ))}
        {f.canReadOutcome && can('follow_ups.manage') && f.status !== 'completed' && (
          <Button size="sm" variant="ghost" onClick={onAssign}>
            {f.assignee ? 'Reassign' : 'Assign'}
          </Button>
        )}
      </div>
    </li>
  );
}

function Suggestions({
  query,
  onCreate,
}: {
  query: { data?: FollowUpSuggestion[]; isLoading: boolean; error: unknown };
  onCreate: (s: FollowUpSuggestion) => void;
}) {
  if (query.isLoading) return <Skeleton className="m-4 h-48" />;
  if (query.error) return <ErrorNote error={query.error} />;
  if (!query.data?.length)
    return (
      <EmptyState title="Nothing to suggest">
        No unpaid dues, unpaid tickets or repeated absences without a follow-up.
      </EmptyState>
    );
  return (
    <ul className="divide-y divide-line">
      {query.data.map((s) => (
        <li
          key={`${s.reason}-${s.relatedId ?? s.member.id}`}
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
        >
          <div>
            <p className="font-medium">{fullName(s.member)}</p>
            <p className="text-sm text-ink-muted">
              {FOLLOW_UP_REASON_LABELS[s.reason]} · {s.summary}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => onCreate(s)}>
            Create follow-up
          </Button>
        </li>
      ))}
    </ul>
  );
}

function useInvalidate() {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: ['follow-ups'] });
    await qc.invalidateQueries({ queryKey: ['follow-up-suggestions'] });
  };
}

function ProgressDialog({
  acting,
  onClose,
}: {
  acting: { row: FollowUpRow; status: Progress } | null;
  onClose: () => void;
}) {
  const invalidate = useInvalidate();
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  useEffect(() => {
    setNote('');
    setDate(addDays(todayAccra(), 7));
  }, [acting]);
  const save = useMutation({
    mutationFn: () =>
      api(`/follow-ups/${acting!.row.id}/progress`, {
        method: 'POST',
        body: {
          status: acting!.status,
          ...(note ? { outcomeNote: note } : {}),
          ...(acting!.status === 'rescheduled' ? { dueDate: date } : {}),
        },
      }),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  if (!acting) return null;
  const closing = acting.status === 'completed' || acting.status === 'unsuccessful';
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${PROGRESS_LABEL[acting.status]}: ${fullName(acting.row.member)}`}
      description={
        closing
          ? 'Only you and the team lead can read this note.'
          : acting.status === 'rescheduled'
            ? 'Choose when to try again.'
            : undefined
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {acting.status === 'rescheduled' && (
          <Field label="New date" htmlFor="fu-date">
            <Input
              id="fu-date"
              type="date"
              required
              min={todayAccra()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
        )}
        {acting.status !== 'in_progress' && (
          <Field label={closing ? 'What happened' : 'Note (optional)'} htmlFor="fu-note">
            <textarea
              id="fu-note"
              className="min-h-24 w-full rounded-lg border border-line px-3 py-2 text-sm"
              required={closing}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        )}
        <ErrorNote error={save.error} />
        <Button type="submit" className="w-full" loading={save.isPending}>
          Save
        </Button>
      </form>
    </Dialog>
  );
}

function useAssignees(enabled: boolean) {
  return useQuery({
    queryKey: ['follow-up-assignees'],
    queryFn: () => api<FollowUpAssignee[]>('/follow-ups/assignees'),
    enabled,
    staleTime: 60_000,
  });
}

function AssignDialog({ row, onClose }: { row: FollowUpRow | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const people = useAssignees(!!row);
  const [who, setWho] = useState('');
  useEffect(() => setWho(row?.assignee?.id ?? ''), [row]);
  const save = useMutation({
    mutationFn: () =>
      api(`/follow-ups/${row!.id}`, { method: 'PATCH', body: { assigneeMemberId: who } }),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  if (!row) return null;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Assign: ${fullName(row.member)}`}
      description="The new assignee also sees earlier outcome notes."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <AssigneeSelect people={people.data} value={who} onChange={setWho} required />
        <ErrorNote error={people.error ?? save.error} />
        <Button type="submit" className="w-full" loading={save.isPending} disabled={!who}>
          Assign
        </Button>
      </form>
    </Dialog>
  );
}

function AssigneeSelect({
  people,
  value,
  onChange,
  required,
}: {
  people?: FollowUpAssignee[];
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  return (
    <Field label="Assign to" htmlFor="fu-assignee">
      <Select
        id="fu-assignee"
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{required ? 'Choose someone' : 'Not yet (leave unassigned)'}</option>
        {people?.map((p) => (
          <option key={p.memberId} value={p.memberId}>
            {p.firstName} {p.lastName} · {p.unitName}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function CreateDialog({ draft, onClose }: { draft: Draft | null; onClose: () => void }) {
  const invalidate = useInvalidate();
  const people = useAssignees(!!draft);
  const [form, setForm] = useState<Draft & { dueDate: string; assignee: string }>();
  const [search, setSearch] = useState('');
  const q = useDebounced(search, 200);
  useEffect(() => {
    if (draft) setForm({ ...draft, dueDate: addDays(todayAccra(), 7), assignee: '' });
    setSearch('');
  }, [draft]);
  const results = useQuery({
    queryKey: ['fu-member-search', q],
    queryFn: () => api<Paginated<MemberBasic>>(`/members${qs({ search: q, pageSize: 6 })}`),
    enabled: !!draft && !form?.memberId && q.trim().length >= 2,
  });
  const save = useMutation({
    mutationFn: () =>
      api('/follow-ups', {
        method: 'POST',
        body: {
          memberId: form!.memberId,
          reason: form!.reason,
          ...(form!.relatedId ? { relatedId: form!.relatedId } : {}),
          details: form!.details || null,
          dueDate: form!.dueDate,
          ...(form!.assignee ? { assigneeMemberId: form!.assignee } : {}),
        },
      }),
    onSuccess: async () => {
      await invalidate();
      onClose();
    },
  });
  if (!draft || !form) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="New follow-up">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Member" htmlFor="fu-member">
          {form.memberId ? (
            <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
              <span>{form.memberLabel}</span>
              {!draft.memberId && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setForm({ ...form, memberId: '', memberLabel: '' })}
                >
                  Change
                </Button>
              )}
            </div>
          ) : (
            <>
              <Input
                id="fu-member"
                placeholder="Search by name, number or phone"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {results.data && (
                <ul className="mt-1 divide-y divide-line rounded-lg border border-line">
                  {results.data.data.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-left text-sm hover:bg-canvas"
                        onClick={() =>
                          setForm({
                            ...form,
                            memberId: m.id,
                            memberLabel: `${fullName(m)} · ${m.memberNumber}`,
                          })
                        }
                      >
                        {fullName(m)} <span className="text-ink-muted">· {m.memberNumber}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Reason" htmlFor="fu-reason">
            <Select
              id="fu-reason"
              value={form.reason}
              disabled={!!draft.relatedId}
              onChange={(e) => setForm({ ...form, reason: e.target.value as FollowUpReason })}
            >
              {FOLLOW_UP_REASONS.map((r) => (
                <option key={r} value={r}>
                  {FOLLOW_UP_REASON_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due" htmlFor="fu-due">
            <Input
              id="fu-due"
              type="date"
              required
              min={todayAccra()}
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </Field>
        </div>
        <Field label="Details" htmlFor="fu-details" hint="Visible to everyone who sees it">
          <Input
            id="fu-details"
            maxLength={1000}
            value={form.details}
            onChange={(e) => setForm({ ...form, details: e.target.value })}
          />
        </Field>
        <AssigneeSelect
          people={people.data}
          value={form.assignee}
          onChange={(v) => setForm({ ...form, assignee: v })}
        />
        <ErrorNote error={people.error ?? save.error} />
        <Button type="submit" className="w-full" loading={save.isPending} disabled={!form.memberId}>
          Create
        </Button>
      </form>
    </Dialog>
  );
}
