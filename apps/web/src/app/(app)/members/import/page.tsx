'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileSpreadsheet } from 'lucide-react';
import {
  MEMBER_IMPORT_FIELDS,
  type ImportPreviewRow,
  type ImportSummary,
  type MemberImportField,
  type Paginated,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatPhone } from '@/lib/format';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorNote,
  Field,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
} from '@/components/ui';

const FIELD_LABEL: Record<MemberImportField, string> = {
  memberNumber: 'Member number',
  fullName: 'Full name (one column)',
  firstName: 'First name',
  middleName: 'Middle name',
  lastName: 'Last name / surname',
  gender: 'Gender',
  dob: 'Date of birth',
  phone: 'Phone',
  email: 'Email',
  profession: 'Profession',
  professionalCategory: 'Professional category',
  employer: 'Employer',
  residentialAddress: 'Residential address',
  joinDate: 'Join date',
  status: 'Status',
};

const OUTCOME_TONE = { new: 'good', duplicate: 'warning', error: 'critical' } as const;

export default function ImportPage() {
  const qc = useQueryClient();
  const [current, setCurrent] = useState<ImportSummary | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [filter, setFilter] = useState<'' | 'new' | 'duplicate' | 'error'>('');
  const [page, setPage] = useState(1);
  const [include, setInclude] = useState<Set<number>>(new Set());

  const history = useQuery({
    queryKey: ['imports'],
    queryFn: () => api<ImportSummary[]>('/imports'),
  });
  const preview = useQuery({
    queryKey: ['import-preview', current?.id, current?.status, filter, page, current?.counts],
    queryFn: () =>
      api<Paginated<ImportPreviewRow>>(
        `/imports/${current!.id}/preview${qs({ outcome: filter, page, pageSize: 25 })}`,
      ),
    enabled: !!current,
  });

  const accept = (s: ImportSummary) => {
    setCurrent(s);
    setMapping(s.mapping);
    setPage(1);
    qc.invalidateQueries({ queryKey: ['imports'] });
  };

  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'members');
      return api<ImportSummary>('/imports', { method: 'POST', body: fd });
    },
    onSuccess: (s) => {
      setInclude(new Set());
      accept(s);
    },
  });
  const remap = useMutation({
    mutationFn: () =>
      api<ImportSummary>(`/imports/${current!.id}/mapping`, { method: 'PUT', body: { mapping } }),
    onSuccess: accept,
  });
  const commit = useMutation({
    mutationFn: () =>
      api<ImportSummary>(`/imports/${current!.id}/commit`, {
        method: 'POST',
        body: { includeDuplicateRows: [...include] },
      }),
    onSuccess: (s) => {
      accept(s);
      qc.invalidateQueries({ queryKey: ['members'] });
    },
  });
  const revert = useMutation({
    mutationFn: (id: string) => api<ImportSummary>(`/imports/${id}/revert`, { method: 'POST' }),
    onSuccess: (s) => {
      if (current?.id === s.id) accept(s);
      qc.invalidateQueries({ queryKey: ['imports'] });
      qc.invalidateQueries({ queryKey: ['members'] });
    },
  });

  const open = current && current.status !== 'committed' && current.status !== 'reverted';

  return (
    <div className="space-y-5">
      <Link
        href="/members"
        className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> Members
      </Link>
      <PageHeader
        title="Import members"
        description="Upload the existing spreadsheet. Nothing is saved until you review the preview and confirm."
      />

      <Card className="p-4 sm:p-5">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-4 py-8 text-center hover:border-brand-600">
          <FileSpreadsheet className="h-8 w-8 text-brand-600" />
          <span className="font-medium">
            {upload.isPending ? 'Reading file…' : 'Choose a .csv or .xlsx file'}
          </span>
          <span className="text-xs text-ink-muted">
            Up to 5 MB. The first row must contain column names.
          </span>
          <input
            type="file"
            className="sr-only"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload.mutate(f);
              e.target.value = '';
            }}
          />
        </label>
        <div className="mt-3">
          <ErrorNote error={upload.error} />
        </div>
      </Card>

      {current && (
        <>
          {current.duplicateOfImportId && current.status !== 'committed' && (
            <div
              className="rounded-lg border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning"
              role="alert"
            >
              This exact file was already imported before. Rows matching existing members are
              flagged as duplicates.
            </div>
          )}

          <Card>
            <CardHeader
              title={`1. Check the columns — ${current.fileName}`}
              description="We guessed which column holds which field. Adjust if needed, then re-check."
            />
            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
              {MEMBER_IMPORT_FIELDS.map((f) => (
                <Field key={f} label={FIELD_LABEL[f]} htmlFor={`map-${f}`}>
                  <Select
                    id={`map-${f}`}
                    value={mapping[f] ?? ''}
                    disabled={!open}
                    onChange={(e) => setMapping({ ...mapping, [f]: e.target.value || null })}
                  >
                    <option value="">— not in file —</option>
                    {current.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </div>
            {open && (
              <div className="border-t border-line px-4 py-3 sm:px-5">
                <Button
                  variant="secondary"
                  loading={remap.isPending}
                  onClick={() => remap.mutate()}
                >
                  Re-check with these columns
                </Button>
                <ErrorNote error={remap.error} />
              </div>
            )}
          </Card>

          <Card>
            <CardHeader
              title="2. Review"
              description={`${current.rowsTotal} rows in file`}
              action={
                <div className="flex flex-wrap gap-2">
                  {(['', 'new', 'duplicate', 'error'] as const).map((o) => (
                    <Button
                      key={o || 'all'}
                      size="sm"
                      variant={filter === o ? 'primary' : 'secondary'}
                      onClick={() => {
                        setFilter(o);
                        setPage(1);
                      }}
                    >
                      {o === ''
                        ? 'All'
                        : `${o[0].toUpperCase()}${o.slice(1)} (${current.counts[o]})`}
                    </Button>
                  ))}
                </div>
              }
            />
            {preview.isLoading ? (
              <Skeleton className="m-4 h-60" />
            ) : (
              <>
                <Table>
                  <thead>
                    <tr>
                      <Th>Row</Th>
                      <Th>Result</Th>
                      <Th>Name</Th>
                      <Th>Phone</Th>
                      <Th>Date of birth</Th>
                      <Th>Notes</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.data?.data.map((r) => {
                      const n = r.normalised as Record<string, string | null> | null;
                      return (
                        <tr key={r.rowNumber}>
                          <Td className="tabular-nums text-ink-muted">{r.rowNumber}</Td>
                          <Td>
                            <div className="flex items-center gap-2">
                              <Badge tone={OUTCOME_TONE[r.outcome]}>{r.outcome}</Badge>
                              {r.outcome === 'duplicate' && open && (
                                <label className="flex items-center gap-1 text-xs">
                                  <input
                                    type="checkbox"
                                    checked={include.has(r.rowNumber)}
                                    onChange={(e) => {
                                      const next = new Set(include);
                                      if (e.target.checked) next.add(r.rowNumber);
                                      else next.delete(r.rowNumber);
                                      setInclude(next);
                                    }}
                                  />
                                  import anyway
                                </label>
                              )}
                            </div>
                          </Td>
                          <Td className="whitespace-nowrap">
                            {n ? (
                              [n.firstName, n.middleName, n.lastName].filter(Boolean).join(' ')
                            ) : (
                              <span className="text-ink-muted">—</span>
                            )}
                          </Td>
                          <Td className="whitespace-nowrap">{n ? formatPhone(n.phone) : '—'}</Td>
                          <Td className="whitespace-nowrap">{n?.dob ? formatDate(n.dob) : '—'}</Td>
                          <Td className="min-w-64 text-xs text-ink-muted">
                            {r.issues.length ? (
                              <ul className="space-y-0.5">
                                {r.issues.map((i, k) => (
                                  <li key={k} className={i.startsWith('Warning') ? '' : 'text-ink'}>
                                    {i}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              'OK'
                            )}
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
                {preview.data && (
                  <Pagination
                    page={page}
                    pageSize={25}
                    total={preview.data.meta.total}
                    onPage={setPage}
                  />
                )}
              </>
            )}
          </Card>

          <Card className="p-4 sm:p-5">
            {current.status === 'committed' ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  <strong>{current.counts.committed}</strong> members imported.
                </p>
                <Button
                  variant="danger"
                  loading={revert.isPending}
                  onClick={() => revert.mutate(current.id)}
                >
                  Undo this import
                </Button>
              </div>
            ) : current.status === 'reverted' ? (
              <p className="text-sm">This import was undone.</p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-ink">
                  Will import <strong>{current.counts.new + include.size}</strong> members.{' '}
                  {current.counts.error > 0 &&
                    `${current.counts.error} rows with errors will be skipped. `}
                  {current.counts.duplicate - include.size > 0 &&
                    `${current.counts.duplicate - include.size} possible duplicates will be skipped.`}
                </p>
                <Button
                  loading={commit.isPending}
                  disabled={current.counts.new + include.size === 0}
                  onClick={() => commit.mutate()}
                >
                  3. Confirm import
                </Button>
              </div>
            )}
            <div className="mt-3 space-y-2">
              <ErrorNote error={commit.error} />
              <ErrorNote error={revert.error} />
            </div>
          </Card>
        </>
      )}

      <Card>
        <CardHeader title="Previous imports" />
        {history.data?.length ? (
          <Table>
            <thead>
              <tr>
                <Th>File</Th>
                <Th>Date</Th>
                <Th>Rows</Th>
                <Th>Imported</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {history.data.map((i) => (
                <tr key={i.id}>
                  <Td>{i.fileName}</Td>
                  <Td className="whitespace-nowrap">{formatDate(i.createdAt)}</Td>
                  <Td className="tabular-nums">{i.rowsTotal}</Td>
                  <Td className="tabular-nums">{i.counts.committed}</Td>
                  <Td>
                    <Badge
                      tone={
                        i.status === 'committed'
                          ? 'good'
                          : i.status === 'reverted'
                            ? 'neutral'
                            : 'warning'
                      }
                    >
                      {i.status}
                    </Badge>
                  </Td>
                  <Td className="text-right">
                    {i.status === 'previewed' && (
                      <Button size="sm" variant="ghost" onClick={() => accept(i)}>
                        Continue
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="px-4 py-6 text-sm text-ink-muted sm:px-5">No imports yet.</p>
        )}
      </Card>
    </div>
  );
}
