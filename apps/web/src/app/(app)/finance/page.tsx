'use client';

import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Paperclip, Plus } from 'lucide-react';
import {
  NOT_A_BANK_BALANCE,
  toMinor,
  type FinanceCategoryRow,
  type FinanceEntryRow,
  type FinanceSummary,
  type FinanceTotals,
  type Paginated,
} from '@chapter-os/shared';
import { api, newIdempotencyKey, qs } from '@/lib/api';
import { formatDate, formatMoney, todayAccra } from '@/lib/format';
import { useCan, useMe } from '@/lib/session';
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
  Pagination,
  Select,
  Skeleton,
  Table,
  Td,
  Th,
} from '@/components/ui';

type EntryList = Paginated<FinanceEntryRow> & { totals: FinanceTotals; note: string };

const yearStart = () => `${todayAccra().slice(0, 4)}-01-01`;

export default function FinancePage() {
  const can = useCan();
  const [from, setFrom] = useState(yearStart);
  const [to, setTo] = useState(todayAccra);
  const [direction, setDirection] = useState('');
  const [verified, setVerified] = useState('');
  const [voided, setVoided] = useState('');
  const [page, setPage] = useState(1);
  const [recording, setRecording] = useState(false);
  const [opened, setOpened] = useState<FinanceEntryRow | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);
  useEffect(() => setPage(1), [from, to, direction, verified, voided]);

  const entries = useQuery({
    queryKey: ['finance-entries', from, to, direction, verified, voided, page],
    queryFn: () =>
      api<EntryList>(
        `/finance/transactions${qs({ from, to, direction, verified, voided, page, pageSize: 25 })}`,
      ),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: ['finance-summary', from, to],
    queryFn: () => api<FinanceSummary>(`/finance/summary${qs({ from, to, groupBy: 'month' })}`),
    enabled: !!from && !!to && from <= to,
  });

  const t = summary.data?.totals;
  return (
    <>
      <PageHeader
        title="Finance"
        description="The chapter's recorded income and expenses. Chapter OS never moves money or connects to the bank."
        actions={
          <>
            {can('finance_categories.manage') && (
              <Button variant="secondary" onClick={() => setCatsOpen(true)}>
                Categories
              </Button>
            )}
            {can('finance_entries.record') && (
              <Button onClick={() => setRecording(true)}>
                <Plus className="h-4 w-4" /> Record entry
              </Button>
            )}
          </>
        }
      />

      <p className="mb-4 flex items-start gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0" /> {NOT_A_BANK_BALANCE}
      </p>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From" htmlFor="f-from">
          <Input id="f-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="f-to">
          <Input id="f-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>

      {t && summary.data && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label="Recorded income" value={t.incomeMinor} />
          <Figure label="Recorded expenses" value={t.expenseMinor} />
          <Figure label="Net recorded" value={t.netMinor} />
          <Card className="col-span-2 p-4 sm:col-span-1">
            <p className="text-sm text-ink-muted">Payments recorded elsewhere</p>
            <p className="mt-1 text-sm tabular-nums">
              Dues {formatMoney(summary.data.receipts.duesMinor)}
              <br />
              Tickets {formatMoney(summary.data.receipts.ticketsMinor)}
            </p>
            <p className="text-xs text-ink-muted">For reconciling; not added to the ledger</p>
          </Card>
        </div>
      )}

      {summary.data && summary.data.rows.length > 1 && (
        <Card className="mb-5">
          <CardHeader title="By month" />
          <Table>
            <thead>
              <tr>
                <Th>Month</Th>
                <Th className="text-right">Income</Th>
                <Th className="text-right">Expenses</Th>
                <Th className="text-right">Net</Th>
              </tr>
            </thead>
            <tbody>
              {summary.data.rows.map((r) => (
                <tr key={r.key}>
                  <Td>{r.label}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(r.incomeMinor)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(r.expenseMinor)}</Td>
                  <Td className="text-right tabular-nums">{formatMoney(r.netMinor)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <Card>
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-3">
          <Select
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            aria-label="Type"
          >
            <option value="">Income and expenses</option>
            <option value="income">Income</option>
            <option value="expense">Expenses</option>
          </Select>
          <Select
            value={verified}
            onChange={(e) => setVerified(e.target.value)}
            aria-label="Verified"
          >
            <option value="">Verified or not</option>
            <option value="yes">Verified</option>
            <option value="no">Not verified</option>
          </Select>
          <Select value={voided} onChange={(e) => setVoided(e.target.value)} aria-label="Voided">
            <option value="">Hide voided</option>
            <option value="include">Include voided</option>
            <option value="only">Voided only</option>
          </Select>
        </div>
        <ErrorNote error={entries.error ?? summary.error} />
        {entries.isLoading ? (
          <Skeleton className="m-4 h-48" />
        ) : !entries.data?.data.length ? (
          <EmptyState title="No entries">Nothing recorded for these filters.</EmptyState>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Description</Th>
                  <Th className="text-right">Amount</Th>
                  <Th className="hidden sm:table-cell">Status</Th>
                </tr>
              </thead>
              <tbody>
                {entries.data.data.map((e) => (
                  <tr
                    key={e.id}
                    className={`cursor-pointer hover:bg-canvas ${e.voidedAt ? 'text-ink-muted' : ''}`}
                    onClick={() => setOpened(e)}
                  >
                    <Td className="whitespace-nowrap">{formatDate(e.entryDate)}</Td>
                    <Td>
                      <span className={e.voidedAt ? 'line-through' : 'font-medium'}>
                        {e.description}
                      </span>
                      {e.hasAttachment && <Paperclip className="ml-1 inline h-3 w-3" />}
                      <span className="block text-xs text-ink-muted">{e.category.name}</span>
                    </Td>
                    <Td
                      className={`whitespace-nowrap text-right tabular-nums ${
                        e.direction === 'expense' ? '' : 'text-good'
                      }`}
                    >
                      {e.direction === 'expense' ? '−' : '+'}
                      {formatMoney(e.amountMinor)}
                    </Td>
                    <Td className="hidden sm:table-cell">
                      <EntryStatus e={e} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination
              page={page}
              pageSize={25}
              total={entries.data.meta.total}
              onPage={setPage}
            />
          </>
        )}
      </Card>

      <RecordDialog open={recording} onClose={() => setRecording(false)} />
      <EntryDialog entry={opened} onClose={() => setOpened(null)} />
      <CategoriesDialog open={catsOpen} onClose={() => setCatsOpen(false)} />
    </>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <Card className="col-span-2 p-4 sm:col-span-1">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(value)}</p>
    </Card>
  );
}

function EntryStatus({ e }: { e: FinanceEntryRow }) {
  if (e.voidedAt)
    return <Badge tone="neutral">{e.correctedByEntryId ? 'corrected' : 'voided'}</Badge>;
  return e.verifiedAt ? (
    <Badge tone="good">verified</Badge>
  ) : (
    <Badge tone="warning">not verified</Badge>
  );
}

function useCategories(enabled = true) {
  return useQuery({
    queryKey: ['finance-categories'],
    queryFn: () => api<FinanceCategoryRow[]>('/finance/categories'),
    enabled,
  });
}

function useRefresh() {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: ['finance-entries'] });
    await qc.invalidateQueries({ queryKey: ['finance-summary'] });
  };
}

interface EntryForm {
  categoryId: string;
  amount: string;
  entryDate: string;
  description: string;
  reference: string;
}

function EntryFields({
  form,
  setForm,
  amountError,
}: {
  form: EntryForm;
  setForm: (f: EntryForm) => void;
  amountError?: string;
}) {
  const cats = useCategories();
  const active = cats.data?.filter((c) => c.active) ?? [];
  return (
    <>
      <Field label="Category" htmlFor="e-cat">
        <Select
          id="e-cat"
          required
          value={form.categoryId}
          onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
        >
          <option value="" disabled>
            Choose a category
          </option>
          {(['income', 'expense'] as const).map((d) => (
            <optgroup key={d} label={d === 'income' ? 'Income' : 'Expenses'}>
              {active
                .filter((c) => c.direction === d)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      {cats.data && !active.length && (
        <p className="text-sm text-ink-muted">No categories yet: the Finance Lead adds them.</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (GH₵)" htmlFor="e-amount" error={amountError}>
          <Input
            id="e-amount"
            inputMode="decimal"
            required
            value={form.amount}
            onChange={(e) => setForm({ ...form, amount: e.target.value })}
          />
        </Field>
        <Field label="Date" htmlFor="e-date">
          <Input
            id="e-date"
            type="date"
            required
            value={form.entryDate}
            onChange={(e) => setForm({ ...form, entryDate: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Description" htmlFor="e-desc">
        <Input
          id="e-desc"
          required
          minLength={3}
          maxLength={500}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
      </Field>
      <Field label="Reference (optional)" htmlFor="e-ref" hint="Receipt or transaction number">
        <Input
          id="e-ref"
          maxLength={100}
          value={form.reference}
          onChange={(e) => setForm({ ...form, reference: e.target.value })}
        />
      </Field>
    </>
  );
}

const emptyForm = (): EntryForm => ({
  categoryId: '',
  amount: '',
  entryDate: todayAccra(),
  description: '',
  reference: '',
});

const toBody = (f: EntryForm) => ({
  categoryId: f.categoryId,
  amountMinor: toMinor(f.amount),
  entryDate: f.entryDate,
  description: f.description,
  reference: f.reference || null,
});

function RecordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const refresh = useRefresh();
  const [form, setForm] = useState(emptyForm);
  const [err, setErr] = useState<string>();
  const [key, setKey] = useState(newIdempotencyKey);
  const save = useMutation({
    mutationFn: (body: ReturnType<typeof toBody>) =>
      api('/finance/transactions', { method: 'POST', body: { ...body, idempotencyKey: key } }),
    onSuccess: async () => {
      await refresh();
      setForm(emptyForm());
      setKey(newIdempotencyKey());
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Record income or expense"
      description="Record money already received or spent. Someone else verifies it."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setErr(undefined);
          try {
            save.mutate(toBody(form));
          } catch {
            setErr('Enter an amount like 150 or 150.00');
          }
        }}
      >
        <EntryFields form={form} setForm={setForm} amountError={err} />
        <ErrorNote error={save.error} />
        <Button type="submit" className="w-full" loading={save.isPending}>
          Save entry
        </Button>
      </form>
    </Dialog>
  );
}

function EntryDialog({ entry, onClose }: { entry: FinanceEntryRow | null; onClose: () => void }) {
  const can = useCan();
  const me = useMe();
  const refresh = useRefresh();
  const [mode, setMode] = useState<'view' | 'void' | 'correct'>('view');
  const [reason, setReason] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    setMode('view');
    setReason('');
    setErr(undefined);
    if (entry)
      setForm({
        categoryId: entry.category.id,
        amount: (entry.amountMinor / 100).toFixed(2),
        entryDate: entry.entryDate,
        description: entry.description,
        reference: entry.reference ?? '',
      });
  }, [entry]);
  const done = async () => {
    await refresh();
    onClose();
  };
  const verify = useMutation({
    mutationFn: () => api(`/finance/transactions/${entry!.id}/verify`, { method: 'POST' }),
    onSuccess: done,
  });
  const voidIt = useMutation({
    mutationFn: () =>
      api(`/finance/transactions/${entry!.id}/void`, { method: 'POST', body: { reason } }),
    onSuccess: done,
  });
  const correct = useMutation({
    mutationFn: (replacement: ReturnType<typeof toBody>) =>
      api(`/finance/transactions/${entry!.id}/correct`, {
        method: 'POST',
        body: { reason, replacement },
      }),
    onSuccess: done,
  });
  const attach = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData();
      body.append('file', file);
      return api(`/finance/transactions/${entry!.id}/attachment`, { method: 'POST', body });
    },
    onSuccess: done,
  });
  if (!entry) return null;
  const mine = entry.recordedByUserId === me.data?.user.id;
  const live = !entry.voidedAt;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={entry.description}>
      <div className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-2">
          <dt className="text-ink-muted">Amount</dt>
          <dd className="tabular-nums">
            {entry.direction === 'expense' ? 'Expense ' : 'Income '}
            {formatMoney(entry.amountMinor)}
          </dd>
          <dt className="text-ink-muted">Category</dt>
          <dd>{entry.category.name}</dd>
          <dt className="text-ink-muted">Date</dt>
          <dd>{formatDate(entry.entryDate)}</dd>
          {entry.reference && (
            <>
              <dt className="text-ink-muted">Reference</dt>
              <dd>{entry.reference}</dd>
            </>
          )}
          <dt className="text-ink-muted">Recorded by</dt>
          <dd>{entry.recordedBy}</dd>
          <dt className="text-ink-muted">Verified</dt>
          <dd>
            {entry.verifiedAt ? `${entry.verifiedBy}, ${formatDate(entry.verifiedAt)}` : 'No'}
          </dd>
          {entry.voidedAt && (
            <>
              <dt className="text-ink-muted">Voided</dt>
              <dd>{entry.voidReason}</dd>
            </>
          )}
        </dl>
        {entry.correctsEntryId && (
          <p className="text-ink-muted">This entry corrects an earlier one, which stays voided.</p>
        )}
        {entry.hasAttachment ? (
          <a
            className="inline-flex items-center gap-1 text-brand-700 underline"
            href={`/api/v1/finance/transactions/${entry.id}/attachment`}
            target="_blank"
            rel="noreferrer"
          >
            <Paperclip className="h-4 w-4" /> Open receipt
          </a>
        ) : (
          live &&
          (mine || can('finance_entries.correct')) && (
            <Field label="Attach receipt (photo or PDF, up to 10 MB)" htmlFor="e-file">
              <Input
                id="e-file"
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                onChange={(e) => e.target.files?.[0] && attach.mutate(e.target.files[0])}
              />
            </Field>
          )
        )}

        {mode === 'view' && live && (
          <div className="flex flex-wrap gap-2">
            {!entry.verifiedAt && can('finance_entries.verify') && !mine && (
              <Button size="sm" loading={verify.isPending} onClick={() => verify.mutate()}>
                Verify
              </Button>
            )}
            {!entry.verifiedAt && (mine || can('finance_entries.correct')) && (
              <Button size="sm" variant="danger" onClick={() => setMode('void')}>
                Void
              </Button>
            )}
            {can('finance_entries.correct') && (
              <Button size="sm" variant="secondary" onClick={() => setMode('correct')}>
                Correct
              </Button>
            )}
          </div>
        )}

        {mode !== 'view' && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (mode === 'void') return voidIt.mutate();
              setErr(undefined);
              try {
                correct.mutate(toBody(form));
              } catch {
                setErr('Enter an amount like 150 or 150.00');
              }
            }}
          >
            {mode === 'correct' && (
              <>
                <p className="text-ink-muted">
                  The original stays visible as voided, linked to the corrected entry.
                </p>
                <EntryFields form={form} setForm={setForm} amountError={err} />
              </>
            )}
            <Field label="Reason" htmlFor="e-reason">
              <Input
                id="e-reason"
                required
                minLength={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button
                type="submit"
                variant={mode === 'void' ? 'danger' : 'primary'}
                loading={voidIt.isPending || correct.isPending}
              >
                {mode === 'void' ? 'Void entry' : 'Save correction'}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setMode('view')}>
                Back
              </Button>
            </div>
          </form>
        )}
        <ErrorNote error={verify.error ?? voidIt.error ?? correct.error ?? attach.error} />
      </div>
    </Dialog>
  );
}

function CategoriesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const cats = useCategories(open);
  const [form, setForm] = useState({ name: '', direction: 'expense' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['finance-categories'] });
  const create = useMutation({
    mutationFn: () => api('/finance/categories', { method: 'POST', body: form }),
    onSuccess: async () => {
      setForm({ ...form, name: '' });
      await refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (c: FinanceCategoryRow) =>
      api(`/finance/categories/${c.id}`, { method: 'PATCH', body: { active: !c.active } }),
    onSuccess: refresh,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Finance categories"
      description="Deactivated categories keep their entries but can't be chosen for new ones."
    >
      <ul className="mb-4 divide-y divide-line rounded-lg border border-line text-sm">
        {cats.data?.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2 p-3">
            <span>
              {c.name}{' '}
              <span className="text-ink-muted">
                · {c.direction}
                {!c.active && ' (inactive)'}
              </span>
            </span>
            <Button size="sm" variant="ghost" onClick={() => toggle.mutate(c)}>
              {c.active ? 'Deactivate' : 'Activate'}
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="grid grid-cols-[1fr_auto] gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Input
          required
          minLength={2}
          placeholder="New category"
          aria-label="New category name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <Select
          aria-label="Direction"
          value={form.direction}
          onChange={(e) => setForm({ ...form, direction: e.target.value })}
        >
          <option value="expense">Expense</option>
          <option value="income">Income</option>
        </Select>
        <Button type="submit" variant="secondary" className="col-span-2" loading={create.isPending}>
          Add category
        </Button>
      </form>
      <ErrorNote error={cats.error ?? create.error ?? toggle.error} />
    </Dialog>
  );
}
