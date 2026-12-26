'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search, Upload, UserPlus } from 'lucide-react';
import { MEMBER_STATUSES, type MemberBasic, type Paginated } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { formatPhone, fullName } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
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

export default function MembersPage() {
  const can = useCan();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  useEffect(() => setPage(1), [q, status]);

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ['members', q, status, page],
    queryFn: () =>
      api<Paginated<MemberBasic>>(`/members${qs({ search: q, status, page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Members"
        description="The chapter’s member directory"
        actions={
          <>
            {can('members.import') && (
              <Button variant="secondary" asChild>
                <Link href="/members/import">
                  <Upload className="h-4 w-4" /> Import
                </Link>
              </Button>
            )}
            {can('members.create') && (
              <Button asChild>
                <Link href="/members/new">
                  <UserPlus className="h-4 w-4" /> Add member
                </Link>
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <Input
              className="pl-9"
              placeholder="Search name, member number or phone"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search members"
            />
          </div>
          <Select
            className="sm:w-48"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Status"
          >
            <option value="">All except archived</option>
            {MEMBER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>
        </div>
        <ErrorNote error={error} />
        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : data?.data.length === 0 ? (
          <EmptyState title="No members found">Try a different search.</EmptyState>
        ) : (
          <div className={isFetching ? 'opacity-70 transition-opacity' : ''}>
            {/* Phone layout: cards */}
            <ul className="divide-y divide-line sm:hidden">
              {data?.data.map((m) => (
                <li key={m.id}>
                  <Link
                    href={`/members/${m.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{fullName(m)}</p>
                      <p className="text-xs text-ink-muted">
                        {m.memberNumber} · {formatPhone(m.phone)}
                      </p>
                    </div>
                    <StatusBadge status={m.status} />
                  </Link>
                </li>
              ))}
            </ul>
            {/* Larger screens: table */}
            <div className="hidden sm:block">
              <Table>
                <thead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Number</Th>
                    <Th>Phone</Th>
                    <Th>Profession</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {data?.data.map((m) => (
                    <tr key={m.id} className="hover:bg-canvas">
                      <Td>
                        <Link
                          href={`/members/${m.id}`}
                          className="font-medium text-ink hover:underline"
                        >
                          {fullName(m)}
                        </Link>
                      </Td>
                      <Td className="tabular-nums text-ink-muted">{m.memberNumber}</Td>
                      <Td className="whitespace-nowrap">{formatPhone(m.phone)}</Td>
                      <Td className="text-ink-muted">{m.profession ?? '—'}</Td>
                      <Td>
                        <StatusBadge status={m.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {data && (
              <Pagination page={page} pageSize={25} total={data.meta.total} onPage={setPage} />
            )}
          </div>
        )}
      </Card>
    </>
  );
}
