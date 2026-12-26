import {
  canChangeMemberStatus,
  CHAPTER_SETTING_KEYS,
  deriveSubscriptionStatus,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUSES,
  defaultChapterSettings,
  settingsUpdateSchema,
  startOfDayInZone,
  MEMBER_STATUS_TRANSITIONS,
  MEMBER_STATUSES,
  formatMoney,
  lastSaturdayOfMonth,
  lastSaturdaysBetween,
  normalizePhone,
  periodEnd,
  toMinor,
  weekdaysBetween,
  deriveTicketStatus,
  FOLLOW_UP_REASON_LABELS,
  FOLLOW_UP_REASONS,
  FOLLOW_UP_STATUS_LABELS,
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_TRANSITIONS,
  followUpCreateSchema,
  followUpProgressSchema,
  TICKET_STATUS_LABELS,
  TICKET_STATUSES,
} from './index';

describe('money', () => {
  it('converts cedis to pesewas without floating point drift', () => {
    expect(toMinor('0.1')).toBe(10);
    expect(toMinor('150')).toBe(15000);
    expect(toMinor('1,234.56')).toBe(123456);
    expect(toMinor(19.99)).toBe(1999);
  });
  it('rejects invalid amounts', () => {
    expect(() => toMinor('1.234')).toThrow();
    expect(() => toMinor('abc')).toThrow();
  });
  it('formats GHS', () => {
    expect(formatMoney(15000)).toBe('GH₵150.00');
    expect(formatMoney(5)).toBe('GH₵0.05');
  });
});

describe('phone', () => {
  it.each([
    ['024 123 4567', '+233241234567'],
    ['+233 24 123 4567', '+233241234567'],
    ['233241234567', '+233241234567'],
    ['241234567', '+233241234567'],
    ['0201234567', '+233201234567'],
  ])('normalises %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
  it('returns null for junk', () => {
    expect(normalizePhone('12')).toBeNull();
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });
});

describe('dates', () => {
  it('finds the last Saturday of a month', () => {
    expect(lastSaturdayOfMonth(2026, 11)).toBe('2026-11-28');
    expect(lastSaturdayOfMonth(2026, 1)).toBe('2026-01-31');
    expect(lastSaturdayOfMonth(2027, 2)).toBe('2027-02-27');
  });
  it('lists Mondays in a range', () => {
    expect(weekdaysBetween('2026-12-01', '2026-12-31', 1)).toEqual([
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
    ]);
  });
  it('lists last Saturdays in a range', () => {
    expect(lastSaturdaysBetween('2026-11-29', '2027-01-31')).toEqual(['2026-12-26', '2027-01-30']);
  });
  it('computes period end', () => {
    expect(periodEnd('2026-01-01', 'annual')).toBe('2026-12-31');
    expect(periodEnd('2026-02-01', 'monthly')).toBe('2026-02-28');
  });
});

describe('membership status transitions', () => {
  it('matches the documented workflow (DOMAIN_MODEL.md §3.2)', () => {
    expect(MEMBER_STATUS_TRANSITIONS).toEqual({
      pending: ['active', 'archived'],
      active: ['inactive', 'suspended', 'transferred', 'archived'],
      inactive: ['active', 'archived'],
      suspended: ['active', 'archived'],
      transferred: ['archived'],
      archived: ['active'],
    });
  });
  it('never allows a no-op and every status can reach archived or is archived', () => {
    for (const s of MEMBER_STATUSES) {
      expect(canChangeMemberStatus(s, s)).toBe(false);
      if (s !== 'archived') expect(canChangeMemberStatus(s, 'archived')).toBe(true);
    }
  });
});

describe('chapter settings catalogue', () => {
  it('lets the update schema accept exactly the catalogue keys', () => {
    expect(Object.keys(settingsUpdateSchema.shape).sort()).toEqual(
      [...CHAPTER_SETTING_KEYS].sort(),
    );
    expect(settingsUpdateSchema.safeParse(defaultChapterSettings()).success).toBe(true);
  });
});

describe('startOfDayInZone', () => {
  it('finds midnight in fixed and DST zones', () => {
    expect(startOfDayInZone('2026-12-14', 'Africa/Accra').toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
    expect(startOfDayInZone('2026-12-14', 'Africa/Lagos').toISOString()).toBe(
      '2026-12-13T23:00:00.000Z',
    );
    expect(startOfDayInZone('2026-07-01', 'Europe/London').toISOString()).toBe(
      '2026-06-30T23:00:00.000Z',
    );
    expect(startOfDayInZone('2026-03-29', 'Europe/London').toISOString()).toBe(
      '2026-03-29T00:00:00.000Z',
    );
  });
});

describe('deriveSubscriptionStatus (DL-039, DL-040)', () => {
  const base = { current: 'unpaid' as const, amountDueMinor: 24000 };
  it('counts recorded money when verification is off', () => {
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 24000,
        verifiedMinor: 0,
        requireVerification: false,
      }),
    ).toBe('paid');
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 1,
        verifiedMinor: 0,
        requireVerification: false,
      }),
    ).toBe('partial');
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 0,
        verifiedMinor: 0,
        requireVerification: false,
      }),
    ).toBe('unpaid');
  });
  it('counts only verified money when verification is on', () => {
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 24000,
        verifiedMinor: 0,
        requireVerification: true,
      }),
    ).toBe('pending_verification');
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 24000,
        verifiedMinor: 100,
        requireVerification: true,
      }),
    ).toBe('partial');
    expect(
      deriveSubscriptionStatus({
        ...base,
        paidMinor: 24000,
        verifiedMinor: 24000,
        requireVerification: true,
      }),
    ).toBe('paid');
  });
  it('keeps waived and labels statuses the Brief-2 way', () => {
    expect(
      deriveSubscriptionStatus({
        ...base,
        current: 'waived',
        paidMinor: 0,
        verifiedMinor: 0,
        requireVerification: true,
      }),
    ).toBe('waived');
    expect(SUBSCRIPTION_STATUS_LABELS.unpaid).toBe('Outstanding');
    expect(Object.keys(SUBSCRIPTION_STATUS_LABELS).sort()).toEqual(
      [...SUBSCRIPTION_STATUSES].sort(),
    );
  });
});

describe('deriveTicketStatus (DL-042, DL-069)', () => {
  const base = { amountDueMinor: 100, verifiedMinor: 0, requireVerification: false };
  it('follows the dues rule and keeps cancelled tickets cancelled', () => {
    expect(deriveTicketStatus({ ...base, current: 'unpaid', paidMinor: 0 })).toBe('unpaid');
    expect(deriveTicketStatus({ ...base, current: 'unpaid', paidMinor: 40 })).toBe('partial');
    expect(deriveTicketStatus({ ...base, current: 'partial', paidMinor: 100 })).toBe('paid');
    expect(
      deriveTicketStatus({ ...base, current: 'unpaid', paidMinor: 100, requireVerification: true }),
    ).toBe('pending_verification');
    expect(deriveTicketStatus({ ...base, current: 'cancelled', paidMinor: 100 })).toBe('cancelled');
  });
  it('labels every status', () => {
    expect(Object.keys(TICKET_STATUS_LABELS).sort()).toEqual([...TICKET_STATUSES].sort());
  });
});

describe('follow-ups (DL-047, DL-070)', () => {
  it('completed is final; pending needs assigning first; unsuccessful can be retried', () => {
    expect(FOLLOW_UP_TRANSITIONS.completed).toEqual([]);
    expect(FOLLOW_UP_TRANSITIONS.pending).toEqual([]);
    expect(FOLLOW_UP_TRANSITIONS.unsuccessful).toEqual(['rescheduled']);
    for (const next of Object.values(FOLLOW_UP_TRANSITIONS).flat())
      expect(next).not.toMatch(/^(pending|assigned)$/);
  });
  it('closing needs a note and rescheduling a date', () => {
    expect(followUpProgressSchema.safeParse({ status: 'completed' }).success).toBe(false);
    expect(
      followUpProgressSchema.safeParse({ status: 'completed', outcomeNote: 'Reached him' }).success,
    ).toBe(true);
    expect(followUpProgressSchema.safeParse({ status: 'rescheduled' }).success).toBe(false);
    expect(
      followUpProgressSchema.safeParse({ status: 'rescheduled', dueDate: '2027-01-05' }).success,
    ).toBe(true);
  });
  it('only dues and ticket follow-ups point at a record', () => {
    const base = { memberId: crypto.randomUUID(), dueDate: '2027-01-05' };
    const relatedId = crypto.randomUUID();
    expect(followUpCreateSchema.safeParse({ ...base, reason: 'absence', relatedId }).success).toBe(
      false,
    );
    expect(
      followUpCreateSchema.safeParse({ ...base, reason: 'subscription', relatedId }).success,
    ).toBe(true);
  });
  it('labels every status and reason', () => {
    expect(Object.keys(FOLLOW_UP_STATUS_LABELS).sort()).toEqual([...FOLLOW_UP_STATUSES].sort());
    expect(Object.keys(FOLLOW_UP_REASON_LABELS).sort()).toEqual([...FOLLOW_UP_REASONS].sort());
  });
});

describe('report permissions', () => {
  it('the zod-free permission map matches the report catalogue', () => {
    const { REPORTS, REPORT_KEYS } = jest.requireActual('./reports');
    const { REPORT_PERMISSIONS } = jest.requireActual('./report-access');
    expect(Object.keys(REPORT_PERMISSIONS).sort()).toEqual([...REPORT_KEYS].sort());
    for (const k of REPORT_KEYS) expect(REPORTS[k].permission).toBe(REPORT_PERMISSIONS[k]);
  });
});
