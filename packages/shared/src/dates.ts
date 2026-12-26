/**
 * Calendar-date helpers. Calendar dates (meeting date, DOB, period start) are plain `YYYY-MM-DD`
 * strings handled in UTC arithmetic, so they never shift with the server's timezone.
 */

export function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseISODate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(s: string, days: number): string {
  const d = parseISODate(s);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}

/** Today's date in the given IANA timezone (default Africa/Accra). */
export function todayInZone(timeZone = 'Africa/Accra', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Last Saturday of the month containing `year-month` (month is 1-12). */
export function lastSaturdayOfMonth(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0)); // day 0 of next month = last day of this month
  const back = (last.getUTCDay() - 6 + 7) % 7; // Saturday = 6
  last.setUTCDate(last.getUTCDate() - back);
  return toISODate(last);
}

/** All dates between from..to inclusive that fall on `weekday` (0=Sunday..6=Saturday). */
export function weekdaysBetween(from: string, to: string, weekday: number): string[] {
  const out: string[] = [];
  const d = parseISODate(from);
  d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
  const end = parseISODate(to);
  while (d <= end) {
    out.push(toISODate(d));
    d.setUTCDate(d.getUTCDate() + 7);
  }
  return out;
}

/** Last Saturdays of every month that fall within from..to inclusive. */
export function lastSaturdaysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const start = parseISODate(from);
  const end = parseISODate(to);
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth() + 1;
  while (y < end.getUTCFullYear() || (y === end.getUTCFullYear() && m <= end.getUTCMonth() + 1)) {
    const sat = lastSaturdayOfMonth(y, m);
    if (sat >= from && sat <= to) out.push(sat);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

/** End date (inclusive) of a subscription period starting on `start`. */
export function periodEnd(start: string, period: 'monthly' | 'annual'): string {
  const d = parseISODate(start);
  if (period === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  else d.setUTCFullYear(d.getUTCFullYear() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return toISODate(d);
}

/** Minutes the zone is ahead of UTC at `instant` (e.g. +60 for Africa/Lagos). */
function zoneOffsetMinutes(timeZone: string, instant: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const wall = Date.UTC(
    +parts.year,
    +parts.month - 1,
    +parts.day,
    +parts.hour,
    +parts.minute,
    +parts.second,
  );
  return Math.round((wall - instant.getTime()) / 60_000);
}

/** The instant a calendar day (YYYY-MM-DD) starts in a time zone. */
export function startOfDayInZone(date: string, timeZone = 'Africa/Accra'): Date {
  const utcMidnight = parseISODate(date).getTime();
  let guess = utcMidnight - zoneOffsetMinutes(timeZone, new Date(utcMidnight)) * 60_000;
  // Second pass settles days where the offset changes around midnight (DST zones).
  guess = utcMidnight - zoneOffsetMinutes(timeZone, new Date(guess)) * 60_000;
  return new Date(guess);
}
