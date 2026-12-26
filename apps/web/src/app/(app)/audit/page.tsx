'use client';

import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { AuditLogRow, Paginated } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  Card,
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

const PAGE_SIZE = 50;

/** Groups offered in the filter; the API takes any `prefix.` the same way. */
const AREAS: [string, string][] = [
  ['member.', 'Members'],
  ['card.', 'Membership cards'],
  ['import.', 'Imports'],
  ['attendance.', 'Attendance'],
  ['meeting.', 'Meetings'],
  ['payment.', 'Payments'],
  ['subscription.', 'Dues'],
  ['dues.', 'Dues generation'],
  ['plan.', 'Subscription plans'],
  ['role.', 'Roles'],
  ['unit.', 'Units'],
  ['invitation.', 'Logins and invitations'],
  ['settings.', 'Settings'],
];

const ENTITY_LINK: Record<string, (id: string) => string> = {
  member: (id) => `/members/${id}`,
  meeting: (id) => `/meetings/${id}`,
};

/** Changed keys between before and after, for a compact one-line summary. */
function changedKeys(before: unknown, after: unknown): string[] {
  const b = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === 'object' ? after : {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]),
  );
}

const show = (v: unknown) =>
  v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v, null, 1);

export default function AuditPage() {
  const can = useCan();
  const [area, setArea] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => setPage(1), [area, from, to]);

  const logs = useQuery({
    queryKey: ['audit', area, from, to, page],
    queryFn: () =>
      api<Paginated<AuditLogRow>>(
        `/audit-logs${qs({ action: area, from, to, page, pageSize: PAGE_SIZE })}`,
      ),
    placeholderData: keepPreviousData,
    enabled: can('audit.read'),
  });

  if (!can('audit.read')) return <EmptyState title="The audit log is for the presidency" />;

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every change made in the system: who, what and when. Entries can’t be edited or deleted."
      />
      <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-3">
        <Field label="Area" htmlFor="audit-area">
          <Select id="audit-area" value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">Everything</option>
            {AREAS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From" htmlFor="audit-from">
          <Input
            id="audit-from"
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="To" htmlFor="audit-to">
          <Input id="audit-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </Card>
      <ErrorNote error={logs.error} />
      <Card>
        {logs.isLoading ? (
          <Skeleton className="m-4 h-64" />
        ) : !logs.data?.data.length ? (
          <EmptyState title="No entries match" />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    <Th className="w-8" />
                    <Th>When</Th>
                    <Th>Who</Th>
                    <Th>Action</Th>
                    <Th>Record</Th>
                    <Th>Changed</Th>
                  </tr>
                </thead>
                <tbody>
                  {logs.data.data.map((r) => {
                    const keys = changedKeys(r.before, r.after);
                    const expanded = open === r.id;
                    const link = ENTITY_LINK[r.entityType]?.(r.entityId);
                    return (
                      <Fragment key={r.id}>
                        <tr className="hover:bg-canvas">
                          <Td>
                            <button
                              aria-label={expanded ? 'Hide details' : 'Show details'}
                              aria-expanded={expanded}
                              onClick={() => setOpen(expanded ? null : r.id)}
                              className="rounded p-1 text-ink-muted hover:bg-brand-50"
                            >
                              {expanded ? (
                                <ChevronDown className="h-4 w-4" />
                              ) : (
                                <ChevronRight className="h-4 w-4" />
                              )}
                            </button>
                          </Td>
                          <Td className="whitespace-nowrap text-sm">
                            {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                          </Td>
                          <Td className="text-sm">
                            {r.actor?.memberId ? (
                              <Link
                                className="hover:underline"
                                href={`/members/${r.actor.memberId}`}
                              >
                                {r.actor.name}
                              </Link>
                            ) : (
                              (r.actor?.name ?? 'System')
                            )}
                          </Td>
                          <Td className="font-mono text-xs">{r.action}</Td>
                          <Td className="text-sm">
                            {link ? (
                              <Link className="text-brand-600 hover:underline" href={link}>
                                {r.entityType.replace(/_/g, ' ')}
                              </Link>
                            ) : (
                              r.entityType.replace(/_/g, ' ')
                            )}
                          </Td>
                          <Td className="max-w-xs truncate text-sm text-ink-muted">
                            {keys.length ? keys.join(', ') : '—'}
                          </Td>
                        </tr>
                        {expanded && (
                          <tr>
                            <Td colSpan={6} className="bg-canvas">
                              <p className="mb-2 font-mono text-xs text-ink-muted">
                                {r.entityType} {r.entityId}
                              </p>
                              {keys.length ? (
                                <table className="text-sm">
                                  <thead>
                                    <tr className="text-left text-xs text-ink-muted">
                                      <th className="pr-6 font-medium">Field</th>
                                      <th className="pr-6 font-medium">Before</th>
                                      <th className="font-medium">After</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {keys.map((k) => (
                                      <tr key={k} className="align-top">
                                        <td className="pr-6 font-medium">{k}</td>
                                        <td className="whitespace-pre-wrap pr-6 text-ink-muted">
                                          {show((r.before as Record<string, unknown> | null)?.[k])}
                                        </td>
                                        <td className="whitespace-pre-wrap">
                                          {show((r.after as Record<string, unknown> | null)?.[k])}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              ) : (
                                <p className="text-sm text-ink-muted">No field changes recorded.</p>
                              )}
                            </Td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={logs.data.meta.total}
              onPage={setPage}
            />
          </>
        )}
      </Card>
    </>
  );
}
