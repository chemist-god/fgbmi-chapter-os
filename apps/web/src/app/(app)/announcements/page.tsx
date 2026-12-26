'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import {
  ANNOUNCEMENT_AUDIENCE_LABELS,
  ANNOUNCEMENT_AUDIENCES,
  type AnnouncementAudience,
  type AnnouncementRow,
  type AnnouncementStatus,
  type Paginated,
} from '@chapter-os/shared';
import { api, qs } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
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
} from '@/components/ui';

const when = (iso: string | null) => (iso ? `${formatDate(iso)} ${formatTime(iso)}` : '');

/** Plain text, shown as text: line breaks kept, nothing interpreted as HTML (DL-074). */
function Body({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm text-ink">{text}</p>;
}

function StateBadge({ a }: { a: AnnouncementRow }) {
  if (a.status === 'draft') return <Badge tone="neutral">Draft</Badge>;
  if (a.status === 'archived') return <Badge tone="neutral">Archived</Badge>;
  if (a.scheduled) return <Badge tone="warning">Scheduled {when(a.publishAt)}</Badge>;
  return <Badge tone="good">Published</Badge>;
}

function useRefresh() {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: ['announcements'] });
    await qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
}

type Form = { title: string; body: string; audience: AnnouncementAudience };
const emptyForm = (): Form => ({ title: '', body: '', audience: 'all_members' });

function EditDialog({
  editing,
  onClose,
}: {
  editing: AnnouncementRow | 'new' | null;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  const existing = editing && editing !== 'new' ? editing : null;
  const [form, setForm] = useState<Form>(emptyForm);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const key = existing?.id ?? (editing === 'new' ? 'new' : null);
  if (key !== loadedFor) {
    setLoadedFor(key);
    setForm(
      existing
        ? { title: existing.title, body: existing.body, audience: existing.audience }
        : emptyForm(),
    );
  }
  const save = useMutation({
    mutationFn: (body: Form) =>
      existing
        ? api(`/announcements/${existing.id}`, { method: 'PATCH', body })
        : api('/announcements', { method: 'POST', body }),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog
      open={!!editing}
      onOpenChange={(o) => !o && onClose()}
      title={existing ? 'Edit announcement' : 'New announcement'}
      description={
        existing?.status === 'published'
          ? 'Members see the change straight away. Every edit is logged.'
          : 'Saved as a draft. Nobody sees it until you publish it.'
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(form);
        }}
      >
        <Field label="Title" htmlFor="an-title">
          <Input
            id="an-title"
            required
            minLength={3}
            maxLength={200}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
        </Field>
        <Field label="Message" htmlFor="an-body">
          <textarea
            id="an-body"
            className="min-h-40 w-full rounded-lg border border-line px-3 py-2 text-sm"
            required
            maxLength={10_000}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </Field>
        <Field label="Who sees it" htmlFor="an-audience">
          <Select
            id="an-audience"
            value={form.audience}
            onChange={(e) => setForm({ ...form, audience: e.target.value as AnnouncementAudience })}
          >
            {ANNOUNCEMENT_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {ANNOUNCEMENT_AUDIENCE_LABELS[a]}
              </option>
            ))}
          </Select>
        </Field>
        <ErrorNote error={save.error} />
        <Button type="submit" className="w-full" loading={save.isPending}>
          {existing ? 'Save changes' : 'Save draft'}
        </Button>
      </form>
    </Dialog>
  );
}

function PublishDialog({
  target,
  onClose,
}: {
  target: AnnouncementRow | null;
  onClose: () => void;
}) {
  const refresh = useRefresh();
  const [later, setLater] = useState(false);
  const [at, setAt] = useState('');
  const publish = useMutation({
    mutationFn: () =>
      api(`/announcements/${target!.id}/publish`, {
        method: 'POST',
        body: later && at ? { publishAt: new Date(at).toISOString() } : {},
      }),
    onSuccess: async () => {
      await refresh();
      setLater(false);
      setAt('');
      onClose();
    },
  });
  return (
    <Dialog
      open={!!target}
      onOpenChange={(o) => !o && onClose()}
      title="Publish announcement"
      description={
        target ? `${target.title} · ${ANNOUNCEMENT_AUDIENCE_LABELS[target.audience]}` : undefined
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          publish.mutate();
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />
          Publish at a later time
        </label>
        {later && (
          <Field label="Publish at" htmlFor="an-at">
            <Input
              id="an-at"
              type="datetime-local"
              required
              value={at}
              onChange={(e) => setAt(e.target.value)}
            />
          </Field>
        )}
        <p className="text-xs text-ink-muted">
          It appears in the app only. Nobody is sent a message, SMS or email.
        </p>
        <ErrorNote error={publish.error} />
        <Button type="submit" className="w-full" loading={publish.isPending}>
          {later ? 'Schedule' : 'Publish now'}
        </Button>
      </form>
    </Dialog>
  );
}

function AnnouncementCard({
  a,
  manage,
  onEdit,
  onPublish,
  onArchive,
}: {
  a: AnnouncementRow;
  manage?: boolean;
  onEdit?: () => void;
  onPublish?: () => void;
  onArchive?: () => void;
}) {
  return (
    <Card className="p-4">
      <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold text-ink">{a.title}</h2>
          <p className="text-xs text-ink-muted">
            {a.publishAt && !a.scheduled
              ? formatDate(a.publishAt)
              : `Created ${formatDate(a.createdAt)}`}
            {a.author && ` · ${a.author}`}
            {a.audience === 'staff' && ` · ${ANNOUNCEMENT_AUDIENCE_LABELS.staff}`}
          </p>
        </div>
        {manage && <StateBadge a={a} />}
      </div>
      <Body text={a.body} />
      {manage && a.status !== 'archived' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={onEdit}>
            Edit
          </Button>
          {a.status === 'draft' && (
            <Button size="sm" onClick={onPublish}>
              Publish
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onArchive}>
            {a.status === 'draft' ? 'Discard' : 'Archive'}
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function AnnouncementsPage() {
  const can = useCan();
  const canManage = can('announcements.manage');
  const canPublish = can('announcements.publish');
  const [view, setView] = useState<'feed' | 'manage'>('feed');
  const [status, setStatus] = useState<AnnouncementStatus | ''>('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AnnouncementRow | 'new' | null>(null);
  const [publishing, setPublishing] = useState<AnnouncementRow | null>(null);
  const refresh = useRefresh();

  const list = useQuery({
    queryKey: ['announcements', view, status, page],
    queryFn: () =>
      api<Paginated<AnnouncementRow>>(
        `/announcements${qs({ view, status: view === 'manage' ? status : undefined, page, pageSize: 20 })}`,
      ),
    placeholderData: keepPreviousData,
  });
  const archive = useMutation({
    mutationFn: (id: string) => api(`/announcements/${id}/archive`, { method: 'POST' }),
    onSuccess: refresh,
  });

  return (
    <>
      <PageHeader
        title="Announcements"
        description="Chapter notices. They complement the WhatsApp group; nobody is messaged."
        actions={
          canManage && (
            <Button onClick={() => setEditing('new')}>
              <Plus className="h-4 w-4" /> New announcement
            </Button>
          )
        }
      />
      {canManage && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-line p-0.5 text-sm" role="tablist">
            {(
              [
                ['feed', 'What members see'],
                ['manage', 'Manage'],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                role="tab"
                aria-selected={view === v}
                className={`rounded-md px-3 py-1.5 ${view === v ? 'bg-brand-600 text-white' : 'text-ink-muted'}`}
                onClick={() => {
                  setView(v);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {view === 'manage' && (
            <Select
              className="w-auto"
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as AnnouncementStatus | '');
                setPage(1);
              }}
            >
              <option value="">All</option>
              <option value="draft">Drafts</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </Select>
          )}
        </div>
      )}
      <ErrorNote error={list.error ?? archive.error} />
      {list.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : list.data?.data.length ? (
        <div className="space-y-3">
          {list.data.data.map((a) => (
            <AnnouncementCard
              key={a.id}
              a={a}
              manage={view === 'manage'}
              onEdit={() => setEditing(a)}
              onPublish={canPublish ? () => setPublishing(a) : undefined}
              onArchive={() => {
                if (
                  confirm(
                    a.status === 'draft'
                      ? 'Discard this draft?'
                      : 'Archive this announcement? Members will no longer see it.',
                  )
                )
                  archive.mutate(a.id);
              }}
            />
          ))}
          <Pagination page={page} pageSize={20} total={list.data.meta.total} onPage={setPage} />
        </div>
      ) : (
        <EmptyState title={view === 'manage' ? 'No announcements yet' : 'No announcements'} />
      )}
      <EditDialog editing={editing} onClose={() => setEditing(null)} />
      <PublishDialog target={publishing} onClose={() => setPublishing(null)} />
    </>
  );
}
