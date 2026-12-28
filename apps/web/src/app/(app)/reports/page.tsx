'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Play } from 'lucide-react';
import type {
  FinanceCategoryRow,
  PlanRow,
  ReportCatalogueEntry,
  ReportColumn,
  ReportResult,
  UnitNode,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatMoney, formatTime } from '@/lib/format';
import { useCan } from '@/lib/session';
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
} from '@/components/ui';

function cell(c: ReportColumn, v: string | number | null) {
  if (v === null || v === '') return '—';
  if (c.type === 'money') return formatMoney(Number(v));
  if (c.type === 'date') return formatDate(String(v));
  if (c.type === 'datetime') return `${formatDate(String(v))} ${formatTime(String(v))}`;
  return String(v).replace(/_/g, ' ');
}

/** Unit tree as indented select options. */
function flattenUnits(nodes: UnitNode[], depth = 0): { value: string; label: string }[] {
  return nodes.flatMap((n) => [
    { value: n.id, label: `${'\u00a0\u00a0'.repeat(depth)}${n.name}` },
    ...flattenUnits(n.children, depth + 1),
  ]);
}

export default function ReportsPage() {
  const can = useCan();
  const catalogue = useQuery({
    queryKey: ['reports'],
    queryFn: () => api<ReportCatalogueEntry[]>('/reports'),
  });
  const plans = useQuery({
    queryKey: ['plans'],
    queryFn: () => api<PlanRow[]>('/subscription-plans'),
    enabled: can('subscriptions.read'),
  });
  const units = useQuery({
    queryKey: ['units'],
    queryFn: () => api<UnitNode[]>('/units/tree'),
    enabled: can('units.read'),
  });
  const unitOptions = flattenUnits(units.data ?? []);
  const categories = useQuery({
    queryKey: ['finance', 'categories'],
    queryFn: () => api<FinanceCategoryRow[]>('/finance/categories'),
    enabled: can('finance.read'),
  });
  const categoryOptions = (direction: 'income' | 'expense') =>
    (categories.data ?? [])
      .filter((c) => c.direction === direction)
      .map((c) => ({ value: c.id, label: c.active ? c.name : `${c.name} (inactive)` }));
  const [key, setKey] = useState<string>('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [ran, setRan] = useState<{ key: string; filters: Record<string, string> } | null>(null);

  const report = catalogue.data?.find((r) => r.key === key) ?? catalogue.data?.[0];
  const preview = useQuery({
    queryKey: ['report', ran],
    queryFn: () => api<ReportResult>(`/reports/${ran!.key}${qs(ran!.filters)}`),
    enabled: !!ran,
  });

  if (catalogue.isLoading) return <Skeleton className="h-64" />;
  if (!catalogue.data?.length)
    return (
      <EmptyState title="No reports for your role">
        Reports follow the data you can already see. Ask the Presidency if you need one.
      </EmptyState>
    );

  const current = { key: report!.key, filters };
  const fileHref = (format: 'csv' | 'xlsx') =>
    `/api/v1/reports/${report!.key}${qs({ ...filters, format })}`;

  return (
    <>
      <PageHeader
        title="Reports"
        description="Preview on screen, then download as CSV or Excel. Every report run is recorded in the audit log."
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[18rem_1fr]">
        <Card className="h-fit">
          <ul className="divide-y divide-line">
            {catalogue.data.map((r) => (
              <li key={r.key}>
                <button
                  className={`w-full px-4 py-3 text-left hover:bg-canvas ${
                    r.key === report!.key ? 'bg-brand-50' : ''
                  }`}
                  aria-current={r.key === report!.key ? 'true' : undefined}
                  onClick={() => {
                    setKey(r.key);
                    setFilters({});
                    setRan(null);
                  }}
                >
                  <span className="block text-sm font-medium">{r.title}</span>
                  <span className="block text-xs text-ink-muted">{r.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title={report!.title} description={report!.description} />
            <form
              className="grid gap-3 p-4 sm:grid-cols-3 sm:p-5"
              onSubmit={(e) => {
                e.preventDefault();
                setRan({ ...current, filters: { ...filters } });
              }}
            >
              {report!.filterFields.map((f) => (
                <Field key={f.key} label={f.label} htmlFor={`f-${f.key}`}>
                  {f.type === 'date' ? (
                    <Input
                      id={`f-${f.key}`}
                      type="date"
                      value={filters[f.key] ?? ''}
                      onChange={(e) => setFilters({ ...filters, [f.key]: e.target.value })}
                    />
                  ) : (
                    <Select
                      id={`f-${f.key}`}
                      value={filters[f.key] ?? ''}
                      onChange={(e) => setFilters({ ...filters, [f.key]: e.target.value })}
                    >
                      <option value="">Any</option>
                      {(f.source === 'plans'
                        ? (plans.data ?? []).map((p) => ({ value: p.id, label: p.name }))
                        : f.source === 'units'
                          ? unitOptions
                          : f.source === 'income-categories'
                            ? categoryOptions('income')
                            : f.source === 'expense-categories'
                              ? categoryOptions('expense')
                              : (f.options ?? [])
                      ).map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ))}
              <div className="flex flex-wrap items-end gap-2 sm:col-span-3">
                <Button type="submit">
                  <Play className="h-4 w-4" /> Preview
                </Button>
                <Button variant="secondary" asChild>
                  <a href={fileHref('csv')} download>
                    <Download className="h-4 w-4" /> CSV
                  </a>
                </Button>
                <Button variant="secondary" asChild>
                  <a href={fileHref('xlsx')} download>
                    <FileSpreadsheet className="h-4 w-4" /> Excel
                  </a>
                </Button>
              </div>
            </form>
          </Card>

          {ran && (
            <Card>
              <ErrorNote error={preview.error} />
              {preview.isLoading ? (
                <Skeleton className="m-4 h-48" />
              ) : preview.data && preview.data.total === 0 ? (
                <EmptyState title="Nothing matches these filters" />
              ) : preview.data ? (
                <>
                  <p className="px-4 pt-3 text-sm text-ink-muted sm:px-5">
                    {preview.data.total} row{preview.data.total === 1 ? '' : 's'}
                    {preview.data.truncated &&
                      ` — showing the first ${preview.data.rows.length}; download for all`}
                  </p>
                  <div className="overflow-x-auto">
                    <Table>
                      <thead>
                        <tr>
                          {preview.data.columns.map((c) => (
                            <Th
                              key={c.key}
                              className={c.type === 'money' ? 'text-right' : undefined}
                            >
                              {c.header}
                            </Th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.data.rows.map((r, i) => (
                          <tr key={i}>
                            {preview.data!.columns.map((c) => (
                              <Td
                                key={c.key}
                                className={`whitespace-nowrap text-sm ${
                                  c.type === 'money' ? 'text-right tabular-nums' : ''
                                }`}
                              >
                                {cell(c, r[c.key])}
                              </Td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </>
              ) : null}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
