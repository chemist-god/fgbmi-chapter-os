export { formatMoney } from '@chapter-os/shared';

const TZ = 'Africa/Accra';

export function formatDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = {}) {
  if (!iso) return '—';
  // Calendar dates (YYYY-MM-DD) are shown as-is in UTC so they never shift by a day.
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: isDateOnly ? 'UTC' : TZ,
    ...opts,
  }).format(new Date(isDateOnly ? `${iso}T00:00:00Z` : iso));
}

export function formatTime(iso: string) {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: TZ,
  }).format(new Date(iso));
}

export function formatPhone(e164: string | null | undefined) {
  if (!e164) return '—';
  const m = e164.match(/^\+233(\d{2})(\d{3})(\d{4})$/);
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : e164;
}

export const fullName = (m: { firstName: string; middleName?: string | null; lastName: string }) =>
  [m.firstName, m.middleName, m.lastName].filter(Boolean).join(' ');

export const MEETING_LABEL: Record<string, string> = {
  monday: 'Monday meeting',
  breakfast: 'Breakfast meeting',
  other: 'Other',
};

export const todayAccra = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
