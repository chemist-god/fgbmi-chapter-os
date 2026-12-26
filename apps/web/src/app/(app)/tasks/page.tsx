'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  TASK_ASSIGNEE_TRANSITIONS,
  TASK_PRIORITIES,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  TASK_TRANSITIONS,
  type AssignmentRow,
  type Paginated,
  type TaskPriority,
  type TaskRow,
  type TaskStatus,
  type TaskSummaryRow,
  type TaskUpdateRow,
  type UnitNode,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatTime, fullName, todayAccra } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  Badge,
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

type Tab = 'mine' | 'subtree' | 'summary';

const STATUS_ACTION: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'Start',
  under_review: 'Send for review',
  completed: 'Complete',
  cancelled: 'Cancel task',
};
const PRIORITY_TONE = { low: 'neutral', normal: 'brand', high: 'critical' } as const;

const flatten = (nodes: UnitNode[], depth = 0): (UnitNode & { depth: number })[] =>
  nodes.flatMap((n) => [{ ...n, depth }, ...flatten(n.children, depth + 1)]);

export default function TasksPage() {
  const can = useCan();
  const manager = can('tasks.manage');
  const [tab, setTab] = useState<Tab>('mine');
  const [state, setState] = useState<'open' | 'overdue' | 'closed' | ''>('open');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => setPage(1), [tab, state, status]);

  const list = useQuery({
    queryKey: ['tasks', tab, state, status, page],
    queryFn: () =>
      api<Paginated<TaskRow>>(`/tasks${qs({ view: tab, state, status, page, pageSize: 25 })}`),
    enabled: tab !== 'summary',
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ['task-summary'],
    queryFn: () => api<TaskSummaryRow[]>('/tasks/summary'),
    enabled: tab === 'summary',
  });

  const tabs: [Tab, string, boolean][] = [
    ['mine', 'My tasks', true],
    ['subtree', 'My teams', manager],
    ['summary', 'Summary', manager],
  ];

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Work for departments and teams: who is doing what, by when."
        actions={
          manager && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" /> New task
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
          {tab !== 'summary' && (
            <>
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
              <Select
                className="w-auto"
                aria-label="Status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">Any status</option>
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TASK_STATUS_LABELS[s]}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>

        {tab === 'summary' ? (
          <SummaryTable query={summary} />
        ) : (
          <>
            <ErrorNote error={list.error} />
            {list.isLoading ? (
              <Skeleton className="m-4 h-48" />
            ) : !list.data?.data.length ? (
              <EmptyState title="No tasks">
                {tab === 'mine'
                  ? 'Tasks assigned to you will appear here.'
                  : 'Nothing matches this filter.'}
              </EmptyState>
            ) : (
              <>
                <ul className="divide-y divide-line">
                  {list.data.data.map((t) => (
                    <li key={t.id}>
                      <button
                        className="flex w-full flex-wrap items-start justify-between gap-2 px-4 py-3 text-left hover:bg-canvas sm:px-5"
                        onClick={() => setOpenId(t.id)}
                      >
                        <div>
                          <p className="font-medium">{t.title}</p>
                          <p className="text-sm text-ink-muted">
                            {t.unit.name}
                            {t.dueDate && (
                              <span className={t.overdue ? 'font-medium text-critical' : undefined}>
                                {' · due '}
                                {formatDate(t.dueDate)}
                                {t.overdue && ' (overdue)'}
                              </span>
                            )}
                            {' · '}
                            {t.assignees.length
                              ? t.assignees.map((a) => fullName(a)).join(', ')
                              : 'no one assigned'}
                          </p>
                        </div>
                        <span className="flex items-center gap-2">
                          {t.priority !== 'normal' && (
                            <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                          )}
                          <StatusBadge status={t.status} label={TASK_STATUS_LABELS[t.status]} />
                        </span>
                      </button>
                    </li>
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
      <TaskDialog id={openId} onClose={() => setOpenId(null)} />
      <CreateTaskDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function SummaryTable({
  query,
}: {
  query: { data?: TaskSummaryRow[]; isLoading: boolean; error: unknown };
}) {
  if (query.isLoading) return <Skeleton className="m-4 h-48" />;
  if (query.error) return <ErrorNote error={query.error} />;
  if (!query.data?.length) return <EmptyState title="No teams to summarise" />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>Department / team</Th>
          {(['todo', 'in_progress', 'under_review', 'completed'] as const).map((s) => (
            <Th key={s} className="text-right">
              {TASK_STATUS_LABELS[s]}
            </Th>
          ))}
          <Th className="text-right">Overdue</Th>
        </tr>
      </thead>
      <tbody>
        {query.data.map((r) => (
          <tr key={r.unit.id}>
            <Td style={{ paddingLeft: `${1 + r.unit.depth * 1.25}rem` }}>{r.unit.name}</Td>
            {(['todo', 'in_progress', 'under_review', 'completed'] as const).map((s) => (
              <Td key={s} className="text-right tabular-nums">
                {r.counts[s]}
              </Td>
            ))}
            <Td className={`text-right tabular-nums ${r.overdue ? 'text-critical' : ''}`}>
              {r.overdue}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function useInvalidateTasks() {
  const qc = useQueryClient();
  return async (id?: string) => {
    await qc.invalidateQueries({ queryKey: ['tasks'] });
    await qc.invalidateQueries({ queryKey: ['task-summary'] });
    if (id) {
      await qc.invalidateQueries({ queryKey: ['task', id] });
      await qc.invalidateQueries({ queryKey: ['task-updates', id] });
    }
  };
}

/** People who can take a task in this unit: anyone holding a role in its subtree. */
function useUnitPeople(unitId: string | undefined) {
  return useQuery({
    queryKey: ['assignments', unitId, true],
    queryFn: () => api<AssignmentRow[]>(`/units/${unitId}/assignments?subtree=true`),
    enabled: !!unitId,
    select: (rows) => {
      const today = todayAccra();
      const seen = new Map<string, AssignmentRow['member']>();
      for (const a of rows) if (!a.endDate || a.endDate > today) seen.set(a.member.id, a.member);
      return [...seen.values()].sort((a, b) => a.lastName.localeCompare(b.lastName));
    },
  });
}

function PeoplePicker({
  unitId,
  value,
  onChange,
}: {
  unitId?: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const people = useUnitPeople(unitId);
  if (!unitId) return null;
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 text-sm font-medium">Assignees</legend>
      <ErrorNote error={people.error} />
      {people.data?.length === 0 && (
        <p className="text-sm text-ink-muted">No one holds a role in this unit yet.</p>
      )}
      <div className="max-h-48 space-y-1 overflow-y-auto">
        {people.data?.map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value.includes(p.id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, p.id] : value.filter((v) => v !== p.id))
              }
            />
            {p.firstName} {p.lastName}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CreateTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const invalidate = useInvalidateTasks();
  const units = useQuery({
    queryKey: ['units'],
    queryFn: () => api<UnitNode[]>('/units/tree'),
    enabled: open,
  });
  const blank = {
    unitId: '',
    title: '',
    description: '',
    priority: 'normal' as TaskPriority,
    dueDate: '',
    assignees: [] as string[],
  };
  const [form, setForm] = useState(blank);
  const save = useMutation({
    mutationFn: () =>
      api<TaskRow>('/tasks', {
        method: 'POST',
        body: {
          unitId: form.unitId,
          title: form.title,
          description: form.description || null,
          priority: form.priority,
          ...(form.dueDate ? { dueDate: form.dueDate } : {}),
          assigneeMemberIds: form.assignees,
        },
      }),
    onSuccess: async () => {
      await invalidate();
      setForm(blank);
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="New task"
      description="You can create tasks in the units you lead and the teams below them."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Department or team" htmlFor="t-unit">
          <Select
            id="t-unit"
            required
            value={form.unitId}
            onChange={(e) => setForm({ ...form, unitId: e.target.value, assignees: [] })}
          >
            <option value="" disabled>
              Choose a unit
            </option>
            {flatten(units.data ?? []).map((u) => (
              <option key={u.id} value={u.id}>
                {'  '.repeat(u.depth)}
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Title" htmlFor="t-title">
          <Input
            id="t-title"
            required
            minLength={3}
            maxLength={200}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </Field>
        <Field label="Details (optional)" htmlFor="t-desc">
          <textarea
            id="t-desc"
            className="min-h-20 w-full rounded-lg border border-line px-3 py-2 text-sm"
            maxLength={4000}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Priority" htmlFor="t-priority">
            <Select
              id="t-priority"
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as TaskPriority })}
            >
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p[0].toUpperCase() + p.slice(1)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due (optional)" htmlFor="t-due">
            <Input
              id="t-due"
              type="date"
              min={todayAccra()}
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </Field>
        </div>
        <PeoplePicker
          unitId={form.unitId || undefined}
          value={form.assignees}
          onChange={(assignees) => setForm({ ...form, assignees })}
        />
        <ErrorNote error={units.error ?? save.error} />
        <Button type="submit" className="w-full" loading={save.isPending} disabled={!form.unitId}>
          Create task
        </Button>
      </form>
    </Dialog>
  );
}

function TaskDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const can = useCan();
  const invalidate = useInvalidateTasks();
  const [comment, setComment] = useState('');
  const [note, setNote] = useState('');
  const [editingPeople, setEditingPeople] = useState<string[] | null>(null);
  useEffect(() => {
    setComment('');
    setNote('');
    setEditingPeople(null);
  }, [id]);
  const task = useQuery({
    queryKey: ['task', id],
    queryFn: () => api<TaskRow>(`/tasks/${id}`),
    enabled: !!id,
  });
  const updates = useQuery({
    queryKey: ['task-updates', id],
    queryFn: () => api<TaskUpdateRow[]>(`/tasks/${id}/updates`),
    enabled: !!id,
  });
  const move = useMutation({
    mutationFn: (status: TaskStatus) =>
      api(`/tasks/${id}/status`, {
        method: 'POST',
        body: { status, ...(note ? { note } : {}) },
      }),
    onSuccess: async () => {
      setNote('');
      await invalidate(id!);
    },
  });
  const post = useMutation({
    mutationFn: () => api(`/tasks/${id}/updates`, { method: 'POST', body: { body: comment } }),
    onSuccess: async () => {
      setComment('');
      await invalidate(id!);
    },
  });
  const setPeople = useMutation({
    mutationFn: (memberIds: string[]) =>
      api(`/tasks/${id}/assignees`, { method: 'PUT', body: { memberIds } }),
    onSuccess: async () => {
      setEditingPeople(null);
      await invalidate(id!);
    },
  });

  const t = task.data;
  const moves: readonly TaskStatus[] = !t
    ? []
    : t.canManage
      ? TASK_TRANSITIONS[t.status]
      : can('tasks.update_assigned')
        ? TASK_ASSIGNEE_TRANSITIONS[t.status]
        : [];
  const open = !!t && t.status !== 'completed' && t.status !== 'cancelled';

  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()} title={t?.title ?? 'Task'}>
      {!t ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <StatusBadge status={t.status} label={TASK_STATUS_LABELS[t.status]} />
            <span>{t.unit.name}</span>
            {t.dueDate && (
              <span className={t.overdue ? 'text-critical' : undefined}>
                · due {formatDate(t.dueDate)}
              </span>
            )}
            <span>· {t.priority} priority</span>
          </div>
          {t.description && <p className="whitespace-pre-wrap text-sm">{t.description}</p>}

          <div className="text-sm">
            <span className="text-ink-muted">Assignees: </span>
            {t.assignees.length ? t.assignees.map((a) => fullName(a)).join(', ') : 'none'}
            {t.canManage && open && editingPeople === null && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setEditingPeople(t.assignees.map((a) => a.id))}
              >
                Change
              </Button>
            )}
          </div>
          {editingPeople !== null && (
            <div className="space-y-2 rounded-lg border border-line p-3">
              <PeoplePicker unitId={t.unit.id} value={editingPeople} onChange={setEditingPeople} />
              <ErrorNote error={setPeople.error} />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  loading={setPeople.isPending}
                  onClick={() => setPeople.mutate(editingPeople)}
                >
                  Save assignees
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditingPeople(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {moves.length > 0 && (
            <div className="space-y-2">
              <Input
                placeholder="Note with the status change (optional)"
                aria-label="Note with the status change"
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                {moves.map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={
                      s === 'cancelled' ? 'danger' : s === 'completed' ? 'primary' : 'secondary'
                    }
                    loading={move.isPending && move.variables === s}
                    onClick={() =>
                      (s !== 'cancelled' || confirm('Cancel this task?')) && move.mutate(s)
                    }
                  >
                    {s === 'in_progress' && t.status === 'under_review'
                      ? 'Send back'
                      : STATUS_ACTION[s]}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <ErrorNote error={move.error} />

          <div>
            <h3 className="mb-2 text-sm font-medium">History</h3>
            {updates.isLoading ? (
              <Skeleton className="h-16" />
            ) : !updates.data?.length ? (
              <p className="text-sm text-ink-muted">Nothing yet.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {updates.data.map((u) => (
                  <li key={u.id} className="rounded-lg bg-canvas px-3 py-2">
                    <p className="text-xs text-ink-muted">
                      {u.author} · {formatDate(u.createdAt)} {formatTime(u.createdAt)}
                    </p>
                    {u.kind === 'status_change' && (
                      <p className="font-medium">
                        {TASK_STATUS_LABELS[u.fromStatus!]} → {TASK_STATUS_LABELS[u.toStatus!]}
                      </p>
                    )}
                    {u.body && <p className="whitespace-pre-wrap">{u.body}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              post.mutate();
            }}
          >
            <Input
              placeholder="Add a comment"
              aria-label="Comment"
              required
              maxLength={2000}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <Button type="submit" variant="secondary" loading={post.isPending}>
              Post
            </Button>
          </form>
          <ErrorNote error={post.error} />
        </div>
      )}
    </Dialog>
  );
}
