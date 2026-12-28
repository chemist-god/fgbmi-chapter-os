'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus, UserPlus } from 'lucide-react';
import type { AssignmentRow, MemberBasic, Paginated, UnitNode } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, fullName, todayAccra } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import { cn } from '@/lib/utils';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
} from '@/components/ui';

type Role = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  permissions: string[];
};

function Tree({
  nodes,
  selected,
  onSelect,
  depth = 0,
}: {
  nodes: UnitNode[];
  selected?: string;
  onSelect: (n: UnitNode) => void;
  depth?: number;
}) {
  return (
    <ul>
      {nodes.map((n) => (
        <li key={n.id}>
          <button
            onClick={() => onSelect(n)}
            className={cn(
              'flex w-full items-center gap-1 rounded-lg py-2 pr-2 text-left text-sm hover:bg-canvas',
              selected === n.id && 'bg-brand-50 font-medium text-brand-700',
            )}
            style={{ paddingLeft: 8 + depth * 18 }}
          >
            {n.children.length > 0 ? (
              <ChevronRight className="h-4 w-4 text-ink-muted" />
            ) : (
              <span className="w-4" />
            )}
            {n.name}
            <span className="ml-auto text-xs text-ink-muted">{n.type.replace('_', '-')}</span>
          </button>
          {n.children.length > 0 && (
            <Tree nodes={n.children} selected={selected} onSelect={onSelect} depth={depth + 1} />
          )}
        </li>
      ))}
    </ul>
  );
}

export default function UnitsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const [selected, setSelected] = useState<UnitNode | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [subName, setSubName] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [pick, setPick] = useState<MemberBasic | null>(null);
  const [roleKey, setRoleKey] = useState('unit_member');
  const [withSubUnits, setWithSubUnits] = useState(false);
  const q = useDebounced(memberSearch);

  const tree = useQuery({ queryKey: ['units'], queryFn: () => api<UnitNode[]>('/units/tree') });
  const roles = useQuery({
    queryKey: ['roles'],
    queryFn: () => api<Role[]>('/roles'),
    enabled: can('roles.read'),
  });
  const unit = selected ?? tree.data?.[0] ?? null;
  const assignments = useQuery({
    queryKey: ['assignments', unit?.id, withSubUnits],
    queryFn: () =>
      api<AssignmentRow[]>(`/units/${unit!.id}/assignments${withSubUnits ? '?subtree=true' : ''}`),
    enabled: !!unit,
  });
  const people = useQuery({
    queryKey: ['assign-search', q],
    queryFn: () => api<Paginated<MemberBasic>>(`/members${qs({ search: q, pageSize: 6 })}`),
    enabled: assignOpen && q.length >= 2 && can('members.read'),
  });

  const createSub = useMutation({
    mutationFn: () =>
      api('/units', { method: 'POST', body: { parentId: unit!.id, name: subName } }),
    onSuccess: () => {
      setSubOpen(false);
      setSubName('');
      qc.invalidateQueries({ queryKey: ['units'] });
    },
  });
  const assign = useMutation({
    mutationFn: () =>
      api(`/units/${unit!.id}/assignments`, {
        method: 'POST',
        body: { memberId: pick!.id, roleKey },
      }),
    onSuccess: () => {
      setAssignOpen(false);
      setPick(null);
      setMemberSearch('');
      qc.invalidateQueries({ queryKey: ['assignments', unit?.id] });
    },
  });
  const end = useMutation({
    mutationFn: (id: string) =>
      api(`/assignments/${id}`, { method: 'PATCH', body: { endDate: todayAccra() } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assignments', unit?.id] }),
  });

  const active = assignments.data?.filter((a) => !a.endDate || a.endDate > todayAccra()) ?? [];
  const past = assignments.data?.filter((a) => a.endDate && a.endDate <= todayAccra()) ?? [];

  return (
    <>
      <PageHeader
        title="Units & roles"
        description="Departments and their teams. A lead can create sub-units and assign people within their own unit."
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="p-2">
          {tree.isLoading ? (
            <Skeleton className="h-64" />
          ) : (
            <Tree nodes={tree.data ?? []} selected={unit?.id} onSelect={setSelected} />
          )}
        </Card>

        {unit && (
          <Card>
            <CardHeader
              title={unit.name}
              description={
                unit.type === 'chapter'
                  ? 'Chapter-wide roles (Presidency, Secretary) are held here'
                  : undefined
              }
              action={
                can('units.manage') && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setSubOpen(true)}>
                      <Plus className="h-4 w-4" /> Sub-unit
                    </Button>
                    <Button size="sm" onClick={() => setAssignOpen(true)}>
                      <UserPlus className="h-4 w-4" /> Assign
                    </Button>
                  </div>
                )
              }
            />
            <ErrorNote error={end.error} />
            {!!unit?.children.length && (
              <label className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm text-ink-muted sm:px-5">
                <input
                  type="checkbox"
                  checked={withSubUnits}
                  onChange={(e) => setWithSubUnits(e.target.checked)}
                />
                Include people in sub-units
              </label>
            )}
            {assignments.isLoading ? (
              <Skeleton className="m-4 h-32" />
            ) : active.length ? (
              <ul className="divide-y divide-line">
                {active.map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5"
                  >
                    <div>
                      <p className="text-sm font-medium">
                        {a.member.firstName} {a.member.lastName}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {a.unitName && a.unitId !== unit?.id ? `${a.unitName} · ` : ''}since{' '}
                        {formatDate(a.startDate)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone="brand">{a.role.name}</Badge>
                      {can('units.manage') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            confirm(`End ${a.member.firstName}'s role as ${a.role.name} today?`) &&
                            end.mutate(a.id)
                          }
                        >
                          End role
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No one assigned yet" />
            )}
            {past.length > 0 && (
              <details className="border-t border-line px-4 py-3 text-sm sm:px-5">
                <summary className="cursor-pointer text-ink-muted">
                  Past assignments ({past.length})
                </summary>
                <ul className="mt-2 space-y-1 text-ink-muted">
                  {past.map((a) => (
                    <li key={a.id}>
                      {a.member.firstName} {a.member.lastName} · {a.role.name} ·{' '}
                      {formatDate(a.startDate)} – {formatDate(a.endDate)}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
        )}
      </div>

      <Dialog open={subOpen} onOpenChange={setSubOpen} title={`New sub-unit under ${unit?.name}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createSub.mutate();
          }}
        >
          <Field label="Name" htmlFor="sub-name" hint="For example: Follow-up Team, Welcome Desk">
            <Input
              id="sub-name"
              required
              minLength={2}
              value={subName}
              onChange={(e) => setSubName(e.target.value)}
            />
          </Field>
          <ErrorNote error={createSub.error} />
          <Button type="submit" className="w-full" loading={createSub.isPending}>
            Create
          </Button>
        </form>
      </Dialog>

      <Dialog
        open={assignOpen}
        onOpenChange={setAssignOpen}
        title={`Assign someone to ${unit?.name}`}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (pick) assign.mutate();
          }}
        >
          <Field label="Member" htmlFor="assign-member">
            {pick ? (
              <div className="flex items-center justify-between rounded-lg border border-line px-3 py-2 text-sm">
                {fullName(pick)}
                <button type="button" className="text-brand-600" onClick={() => setPick(null)}>
                  Change
                </button>
              </div>
            ) : (
              <>
                <Input
                  id="assign-member"
                  placeholder="Search by name"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                />
                {people.data?.data.length ? (
                  <ul className="mt-1 divide-y divide-line rounded-lg border border-line">
                    {people.data.data.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          className="w-full px-3 py-2 text-left text-sm hover:bg-canvas"
                          onClick={() => setPick(p)}
                        >
                          {fullName(p)}{' '}
                          <span className="text-xs text-ink-muted">{p.memberNumber}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </Field>
          <Field
            label="Role"
            htmlFor="assign-role"
            hint={roles.data?.find((r) => r.key === roleKey)?.description ?? undefined}
          >
            <Select id="assign-role" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
              {roles.data?.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          <ErrorNote error={assign.error} />
          <Button type="submit" className="w-full" disabled={!pick} loading={assign.isPending}>
            Assign role
          </Button>
          <p className="text-xs text-ink-muted">
            You can only give roles whose permissions you hold yourself. Every change is recorded.
          </p>
        </form>
      </Dialog>
    </>
  );
}
