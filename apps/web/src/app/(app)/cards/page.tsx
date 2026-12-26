'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Printer } from 'lucide-react';
import type { CardListRow, Paginated } from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, fullName } from '@/lib/format';
import { useDebounced } from '@/lib/hooks';
import { useCan } from '@/lib/session';
import {
  Button,
  Card,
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

const PAGE_SIZE = 50;

export default function CardsPage() {
  const can = useCan();
  const manage = can('cards.manage');
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('pending');
  const [printed, setPrinted] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const q = useDebounced(search);
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [q, status, printed]);

  const cards = useQuery({
    queryKey: ['cards-list', q, status, printed, page],
    queryFn: () =>
      api<Paginated<CardListRow>>(
        `/cards${qs({ search: q, status, printed, page, pageSize: PAGE_SIZE })}`,
      ),
    placeholderData: keepPreviousData,
  });

  const printLog = useMutation({
    mutationFn: (cardIds: string[]) =>
      api<{ printed: number }>('/cards/print-log', { method: 'POST', body: { cardIds } }),
    onSuccess: () => {
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ['cards-list'] });
    },
  });

  const rows = cards.data?.data ?? [];
  const printable = rows.filter((c) => c.status === 'pending' || c.status === 'issued');
  const allSelected = printable.length > 0 && printable.every((c) => selected.has(c.id));
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const exportStatus = status === 'pending' || status === 'issued' ? status : 'all';
  const exportable = status === '' || status === 'pending' || status === 'issued';

  return (
    <>
      <PageHeader
        title="Membership cards"
        description="Cards waiting to be printed, printed, issued, and replaced."
        actions={
          manage &&
          exportable && (
            <Button variant="secondary" asChild>
              <a
                href={`/api/v1/cards/print-export.csv${qs({ status: exportStatus, printed })}`}
                download
              >
                <Download className="h-4 w-4" /> Download print file
              </a>
            </Button>
          )
        }
      />

      <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-3">
        <Field label="Search" htmlFor="card-search">
          <Input
            id="card-search"
            placeholder="Name, number or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field label="Status" htmlFor="card-status">
          <Select id="card-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any</option>
            <option value="pending">Pending (not handed out)</option>
            <option value="issued">Issued</option>
            <option value="lost">Lost</option>
            <option value="revoked">Revoked</option>
          </Select>
        </Field>
        <Field label="Printed" htmlFor="card-printed">
          <Select id="card-printed" value={printed} onChange={(e) => setPrinted(e.target.value)}>
            <option value="">Any</option>
            <option value="no">Not printed yet</option>
            <option value="yes">Printed at least once</option>
          </Select>
        </Field>
      </Card>

      {manage && selected.size > 0 && (
        <div
          className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-brand-100 bg-brand-50 px-4 py-2 text-sm"
          role="status"
        >
          {selected.size} selected
          <Button
            size="sm"
            loading={printLog.isPending}
            onClick={() => printLog.mutate([...selected])}
          >
            <Printer className="h-4 w-4" /> Record as printed
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}
      <ErrorNote error={printLog.error ?? cards.error} />

      <Card>
        {cards.isLoading ? (
          <Skeleton className="m-4 h-64" />
        ) : rows.length === 0 ? (
          <EmptyState title="No cards match">
            Cards are created from a member’s page. Change the filters to see others.
          </EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table>
                <thead>
                  <tr>
                    {manage && (
                      <Th className="w-10">
                        <input
                          type="checkbox"
                          aria-label="Select all printable cards on this page"
                          checked={allSelected}
                          onChange={() =>
                            setSelected(
                              allSelected ? new Set() : new Set(printable.map((c) => c.id)),
                            )
                          }
                        />
                      </Th>
                    )}
                    <Th>Member</Th>
                    <Th>Card</Th>
                    <Th>Status</Th>
                    <Th>Printed</Th>
                    <Th>Photo</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const canPrint = c.status === 'pending' || c.status === 'issued';
                    return (
                      <tr key={c.id} className="hover:bg-canvas">
                        {manage && (
                          <Td>
                            <input
                              type="checkbox"
                              aria-label={`Select card ${c.cardNumber}`}
                              disabled={!canPrint}
                              checked={selected.has(c.id)}
                              onChange={() => toggle(c.id)}
                            />
                          </Td>
                        )}
                        <Td>
                          <Link
                            href={`/members/${c.member.id}`}
                            className="font-medium text-ink hover:underline"
                          >
                            {fullName(c.member)}
                          </Link>
                          <div className="text-xs text-ink-muted">{c.member.memberNumber}</div>
                        </Td>
                        <Td className="font-mono text-sm">
                          {c.cardNumber}
                          {c.replacesCardId && (
                            <div className="font-sans text-xs text-ink-muted">Replacement</div>
                          )}
                        </Td>
                        <Td>
                          <StatusBadge status={c.status} />
                        </Td>
                        <Td className="whitespace-nowrap text-sm">
                          {c.printCount === 0
                            ? 'Not yet'
                            : `${c.printCount}× · ${formatDate(c.lastPrintedAt)}`}
                        </Td>
                        <Td className="text-sm text-ink-muted">
                          {c.member.hasPhoto ? 'Yes' : 'Missing'}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            {cards.data && (
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={cards.data.meta.total}
                onPage={setPage}
              />
            )}
          </>
        )}
      </Card>
      {manage && (
        <p className="mt-3 text-xs text-ink-muted">
          The print file holds each card’s QR code and a photo link that works for 72 hours without
          a login. Send it only to the printer, then delete it.
        </p>
      )}
    </>
  );
}
