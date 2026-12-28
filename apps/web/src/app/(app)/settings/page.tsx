'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CHAPTER_SETTINGS,
  CHAPTER_SETTING_KEYS,
  type ChapterSettingKey,
  type ChapterSettings,
  type SettingsView,
} from '@chapter-os/shared';
import { api } from '@/lib/api';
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
  Skeleton,
} from '@/components/ui';

const LEVEL_LABEL: Record<string, string> = {
  organization: 'Organisation',
  country: 'Country',
  region: 'Region',
  chapter: 'Chapter',
};

type Draft = Record<ChapterSettingKey, string | boolean>;

const toDraft = (s: ChapterSettings): Draft =>
  Object.fromEntries(
    CHAPTER_SETTING_KEYS.map((k) => [k, typeof s[k] === 'boolean' ? s[k] : String(s[k])]),
  ) as Draft;

/** Turn the form's strings back into typed values and validate each against the catalogue. */
function parseDraft(draft: Draft) {
  const values: Partial<Record<ChapterSettingKey, unknown>> = {};
  const errors: Partial<Record<ChapterSettingKey, string>> = {};
  for (const k of CHAPTER_SETTING_KEYS) {
    const raw = draft[k];
    const value = typeof raw === 'boolean' ? raw : raw.trim() === '' ? NaN : Number(raw);
    const parsed = CHAPTER_SETTINGS[k].schema.safeParse(value);
    if (parsed.success) values[k] = parsed.data;
    else errors[k] = parsed.error.issues[0]?.message ?? 'Invalid value';
  }
  return { values, errors };
}

export default function SettingsPage() {
  const can = useCan();
  const qc = useQueryClient();
  const allowed = can('settings.manage');
  const view = useQuery({
    queryKey: ['settings'],
    queryFn: () => api<SettingsView>('/settings'),
    enabled: allowed,
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (view.data) setDraft(toDraft(view.data.settings));
  }, [view.data]);

  const save = useMutation({
    mutationFn: (body: Partial<Record<ChapterSettingKey, unknown>>) =>
      api<SettingsView>('/settings', { method: 'PATCH', body }),
    onSuccess: (data) => {
      qc.setQueryData(['settings'], data);
      qc.invalidateQueries({ queryKey: ['absentees'] });
      setSaved(true);
    },
  });

  if (!allowed)
    return (
      <EmptyState title="Settings are for the presidency">
        Ask the President or Vice President if a setting needs to change.
      </EmptyState>
    );

  const chapter = view.data?.chapter;
  const parsed = draft ? parseDraft(draft) : null;
  const dirty =
    !!draft &&
    !!view.data &&
    CHAPTER_SETTING_KEYS.some((k) => draft[k] !== toDraft(view.data.settings)[k]);

  return (
    <>
      <PageHeader
        title="Settings"
        description="How this chapter is set up, and the rules it runs by."
      />
      {view.error && <ErrorNote error={view.error} />}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Chapter"
            description="Set when the chapter was created. Ask the platform administrator to change these."
          />
          {!chapter ? (
            <Skeleton className="m-4 h-40" />
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 px-4 py-4 text-sm sm:px-5">
              <dt className="text-ink-muted">Name</dt>
              <dd className="font-medium">{chapter.name}</dd>
              <dt className="text-ink-muted">Part of</dt>
              <dd>
                <ol className="flex flex-wrap items-center gap-1">
                  {chapter.hierarchy.map((h, i) => (
                    <li key={h.id} className="flex items-center gap-1">
                      {i > 0 && <span className="text-ink-muted">›</span>}
                      <span title={LEVEL_LABEL[h.level]}>{h.name}</span>
                    </li>
                  ))}
                </ol>
              </dd>
              <dt className="text-ink-muted">Member numbers</dt>
              <dd>{chapter.memberNumberPrefix ? `${chapter.memberNumberPrefix}-0001` : '—'}</dd>
              <dt className="text-ink-muted">Time zone</dt>
              <dd>{chapter.timezone}</dd>
              <dt className="text-ink-muted">Currency</dt>
              <dd>{chapter.currency}</dd>
            </dl>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Rules"
            description="Changes apply straight away and are recorded in the audit log."
          />
          {!draft || !parsed ? (
            <Skeleton className="m-4 h-40" />
          ) : (
            <form
              className="space-y-4 px-4 py-4 sm:px-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (Object.keys(parsed.errors).length) return;
                setSaved(false);
                save.mutate(parsed.values);
              }}
            >
              {CHAPTER_SETTING_KEYS.map((k) => {
                const def = CHAPTER_SETTINGS[k];
                const value = draft[k];
                const update = (v: string | boolean) => {
                  setSaved(false);
                  setDraft({ ...draft, [k]: v });
                };
                return typeof value === 'boolean' ? (
                  <label key={k} className="flex items-start gap-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={value}
                      onChange={(e) => update(e.target.checked)}
                    />
                    <span>
                      <span className="block font-medium">{def.label}</span>
                      <span className="text-ink-muted">{def.description}</span>
                    </span>
                  </label>
                ) : (
                  <Field
                    key={k}
                    label={def.label}
                    htmlFor={k}
                    hint={`${def.description} Default: ${String(def.default)}.`}
                    error={parsed.errors[k]}
                  >
                    <Input
                      id={k}
                      type="number"
                      inputMode="numeric"
                      className="w-32"
                      value={value}
                      onChange={(e) => update(e.target.value)}
                    />
                  </Field>
                );
              })}
              {save.error && <ErrorNote error={save.error} />}
              <div className="flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={!dirty || save.isPending || Object.keys(parsed.errors).length > 0}
                >
                  {save.isPending ? 'Saving…' : 'Save changes'}
                </Button>
                {saved && !dirty && (
                  <span className="text-sm text-good" role="status">
                    Saved
                  </span>
                )}
              </div>
            </form>
          )}
        </Card>
      </div>
    </>
  );
}
