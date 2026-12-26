import { RoleKey, SYSTEM_ROLES } from '@chapter-os/shared';
import { Action, Actor, can, canAssignRole, canReadMember, effectivePermissions } from './policy';

const ROOT = '/root/';
const UNITS = {
  root: ROOT,
  presidency: `${ROOT}presidency/`,
  membership: `${ROOT}membership/`,
  followUpTeam: `${ROOT}membership/follow-up/`,
  finance: `${ROOT}finance/`,
  publicity: `${ROOT}publicity/`,
};

/** Where each role is normally held (PRD §3.2). */
const HOME: Record<RoleKey, string> = {
  president: UNITS.root,
  vice_president: UNITS.root,
  secretary: UNITS.root,
  membership_lead: UNITS.membership,
  membership_officer: UNITS.followUpTeam,
  finance_lead: UNITS.finance,
  finance_officer: UNITS.finance,
  publicity_lead: UNITS.publicity,
  team_lead: UNITS.followUpTeam,
  unit_member: UNITS.publicity,
};

function actorWith(role: RoleKey | null, memberId = 'm-self'): Actor {
  const grants = role
    ? SYSTEM_ROLES[role].permissions.map((permission) => ({
        permission,
        unitId: 'u',
        unitPath: HOME[role],
        roleKey: role,
      }))
    : [];
  return { userId: 'u-1', tenantId: 't-1', memberId, isPlatformAdmin: false, grants };
}

type Row = [Action, Partial<Record<RoleKey | 'member', boolean>>];

/**
 * Permission matrix (PRD §3.3) for modules A–C. `true` = allowed; omitted = denied.
 * Changing a role's permissions must update this table, which makes the change visible in review.
 */
const MATRIX: Row[] = [
  [
    'members.read',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
      finance_lead: true,
      finance_officer: true,
      team_lead: true,
    },
  ],
  [
    'members.read_pii',
    { president: true, vice_president: true, secretary: true, membership_lead: true },
  ],
  ['members.create', { membership_lead: true }],
  ['members.update', { membership_lead: true }],
  ['members.import', { membership_lead: true }],
  ['members.erase', { membership_lead: true }],
  [
    'cards.read',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
    },
  ],
  ['cards.manage', { membership_lead: true }],
  [
    'subscriptions.read',
    {
      president: true,
      vice_president: true,
      membership_lead: true,
      finance_lead: true,
      finance_officer: true,
    },
  ],
  ['subscription_plans.manage', { finance_lead: true }],
  ['subscription_payments.record', { finance_lead: true, finance_officer: true }],
  ['subscription_payments.void', { finance_lead: true }],
  ['subscriptions.waive', { finance_lead: true }],
  [
    'meetings.read',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
      finance_lead: true,
      finance_officer: true,
      publicity_lead: true,
      team_lead: true,
      unit_member: true,
    },
  ],
  ['meetings.manage', { secretary: true, membership_lead: true }],
  [
    'attendance.read',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
    },
  ],
  ['attendance.record', { membership_lead: true, membership_officer: true }],
  ['attendance.delete', { membership_lead: true }],
  [
    'analytics.attendance',
    { president: true, vice_president: true, secretary: true, membership_lead: true },
  ],
  ['audit.read', { president: true, vice_president: true }],
  [
    'users.invite',
    { president: true, vice_president: true, membership_lead: true, finance_lead: true },
  ],
  ['dashboard.executive', { president: true, vice_president: true, secretary: true }],
  // M3: breakfast and follow-ups
  [
    'breakfast.read',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
      finance_lead: true,
      finance_officer: true,
    },
  ],
  ['breakfast.manage', { finance_lead: true }],
  ['ticket_payments.record', { finance_lead: true, finance_officer: true }],
  ['ticket_payments.void', { finance_lead: true }],
  ['ticket_payments.verify', { finance_lead: true }],
  ['follow_ups.read', { president: true, vice_president: true, membership_lead: true }],
  ['follow_ups.manage', { membership_lead: true, team_lead: true }],
  [
    'follow_ups.update_assigned',
    { membership_lead: true, membership_officer: true, team_lead: true },
  ],
  // M5: finance (DL-064: Presidency and Finance only; Brief-2 scenario 11)
  [
    'finance.read',
    { president: true, vice_president: true, finance_lead: true, finance_officer: true },
  ],
  ['finance_entries.record', { finance_lead: true, finance_officer: true }],
  ['finance_entries.verify', { finance_lead: true }],
  ['finance_entries.correct', { finance_lead: true }],
  ['finance_categories.manage', { finance_lead: true }],
  // M5: announcements (DL-049, Q24)
  ['announcements.manage', { secretary: true }],
  ['announcements.publish', { secretary: true }],
  [
    'dashboard.finance',
    { president: true, vice_president: true, finance_lead: true, finance_officer: true },
  ],
  // M4: tasks
  [
    'tasks.manage',
    {
      president: true,
      vice_president: true,
      membership_lead: true,
      finance_lead: true,
      publicity_lead: true,
      team_lead: true,
    },
  ],
  [
    'tasks.update_assigned',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
      finance_lead: true,
      finance_officer: true,
      publicity_lead: true,
      team_lead: true,
      unit_member: true,
    },
  ],
  [
    'self.read_profile',
    {
      president: true,
      vice_president: true,
      secretary: true,
      membership_lead: true,
      membership_officer: true,
      finance_lead: true,
      finance_officer: true,
      publicity_lead: true,
      team_lead: true,
      unit_member: true,
      member: true,
    },
  ],
];

describe('permission matrix', () => {
  const roles = [...(Object.keys(SYSTEM_ROLES) as RoleKey[]), 'member' as const];
  for (const [action, allowed] of MATRIX) {
    for (const role of roles) {
      const expected = allowed[role] === true;
      it(`${role} ${expected ? 'CAN' : 'cannot'} ${action}`, () => {
        const actor = actorWith(role === 'member' ? null : role);
        expect(can(actor, action)).toBe(expected);
      });
    }
  }
});

describe('unit subtree scoping', () => {
  it('a lead manages units in their own subtree', () => {
    const lead = actorWith('membership_lead');
    expect(can(lead, 'units.manage', { unitPath: UNITS.membership })).toBe(true);
    expect(can(lead, 'units.manage', { unitPath: UNITS.followUpTeam })).toBe(true);
  });
  it('a lead never manages upward or sideways', () => {
    const lead = actorWith('membership_lead');
    expect(can(lead, 'units.manage', { unitPath: UNITS.root })).toBe(false);
    expect(can(lead, 'units.manage', { unitPath: UNITS.finance })).toBe(false);
  });
  it('the President manages the whole tree', () => {
    const president = actorWith('president');
    for (const path of Object.values(UNITS)) {
      expect(can(president, 'units.manage', { unitPath: path })).toBe(true);
    }
  });
  it('a path prefix must match whole segments', () => {
    const lead = actorWith('membership_lead');
    expect(can(lead, 'units.manage', { unitPath: `${ROOT}membership-other/` })).toBe(false);
  });
});

describe('team lead (DL-063, M4)', () => {
  it('manages tasks, follow-ups and units only inside their own team', () => {
    const lead = actorWith('team_lead');
    for (const p of ['tasks.manage', 'follow_ups.manage', 'units.manage'] as const) {
      expect(can(lead, p, { unitPath: UNITS.followUpTeam })).toBe(true);
      expect(can(lead, p, { unitPath: `${UNITS.followUpTeam}callers/` })).toBe(true);
      expect(can(lead, p, { unitPath: UNITS.membership })).toBe(false);
      expect(can(lead, p, { unitPath: UNITS.finance })).toBe(false);
    }
  });
  it('a lead manages tasks of their department but not a sibling department', () => {
    const fl = actorWith('finance_lead');
    expect(can(fl, 'tasks.manage', { unitPath: UNITS.finance })).toBe(true);
    expect(can(fl, 'tasks.manage', { unitPath: UNITS.membership })).toBe(false);
  });
});

describe('role assignment (no privilege escalation)', () => {
  it('the Membership Lead can appoint a team lead in their subtree; the Finance Lead cannot (no follow-up rights)', () => {
    const perms = SYSTEM_ROLES.team_lead.permissions;
    expect(canAssignRole(actorWith('membership_lead'), perms, UNITS.followUpTeam)).toBe(true);
    expect(canAssignRole(actorWith('finance_lead'), perms, UNITS.finance)).toBe(false);
  });
  const perms = (r: RoleKey) => SYSTEM_ROLES[r].permissions;
  it('a membership lead can assign membership officers in their subtree', () => {
    const lead = actorWith('membership_lead');
    expect(canAssignRole(lead, perms('membership_officer'), UNITS.followUpTeam)).toBe(true);
  });
  it('a membership lead cannot create finance officers', () => {
    const lead = actorWith('membership_lead');
    expect(canAssignRole(lead, perms('finance_officer'), UNITS.membership)).toBe(false);
  });
  it('a membership lead cannot assign roles outside their subtree', () => {
    const lead = actorWith('membership_lead');
    expect(canAssignRole(lead, perms('unit_member'), UNITS.publicity)).toBe(false);
  });
  it('the President can assign any role anywhere (audited)', () => {
    const president = actorWith('president');
    expect(canAssignRole(president, perms('finance_lead'), UNITS.finance)).toBe(true);
  });
});

describe('self access', () => {
  it('a member can read only their own record', () => {
    const member = actorWith(null, 'm-1');
    expect(canReadMember(member, 'm-1', true)).toBe(true);
    expect(canReadMember(member, 'm-2')).toBe(false);
    expect(can(member, 'self.read_attendance', { memberId: 'm-2' })).toBe(false);
  });
  it('users without a tenant get nothing', () => {
    expect(can({ ...actorWith('president'), tenantId: null }, 'members.read')).toBe(false);
  });
  it('effective permissions include self keys for members', () => {
    expect(effectivePermissions(actorWith(null))).toContain('self.read_profile');
  });
});
