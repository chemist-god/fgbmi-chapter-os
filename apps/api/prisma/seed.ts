/**
 * Demo seed for local development and the leadership review. All people are fictional.
 * Run: pnpm db:seed   (or pnpm db:reset to wipe and reseed)
 */
import '../src/env';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  addDays,
  lastSaturdaysBetween,
  periodEnd,
  RoleKey,
  todayInZone,
  weekdaysBetween,
} from '@chapter-os/shared';
import { randomBytes } from 'crypto';
import {
  provisionStructureTenant,
  provisionTenant,
  syncPermissionsAndRoles,
} from '../src/tenancy/provision';
import { AuthService } from '../src/auth/auth.service';

const prisma = new PrismaClient();
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'Password123!';
const TENANT_SLUG = 'young-executives-accra';

// Deterministic RNG so every reseed produces the same demo data.
let seed = 20261129;
const rand = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T>(arr: readonly T[]) => arr[Math.floor(rand() * arr.length)];
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const FIRST_M = [
  'Kwame',
  'Kofi',
  'Yaw',
  'Kwabena',
  'Kojo',
  'Kwaku',
  'Kwasi',
  'Nii',
  'Selorm',
  'Elikem',
  'Fiifi',
  'Ebo',
  'Nana',
  'Daniel',
  'Samuel',
  'Emmanuel',
  'Joseph',
  'Isaac',
  'Prince',
  'Richard',
];
const FIRST_F = [
  'Ama',
  'Akosua',
  'Abena',
  'Efua',
  'Adwoa',
  'Yaa',
  'Afua',
  'Esi',
  'Naa',
  'Dzifa',
  'Selasi',
  'Akua',
  'Grace',
  'Priscilla',
  'Mavis',
  'Gifty',
  'Linda',
  'Esther',
  'Joyce',
  'Comfort',
];
const LAST = [
  'Mensah',
  'Owusu',
  'Boateng',
  'Asante',
  'Osei',
  'Agyeman',
  'Appiah',
  'Darko',
  'Addo',
  'Quaye',
  'Tetteh',
  'Amoah',
  'Ofori',
  'Annan',
  'Sarpong',
  'Acheampong',
  'Badu',
  'Nkrumah',
  'Lartey',
  'Danquah',
  'Adjei',
  'Gyamfi',
  'Kuffour',
  'Ankrah',
  'Bonsu',
];
const JOBS: [string, string][] = [
  ['Software Engineer', 'Hubtel'],
  ['Accountant', 'Ernst & Young Ghana'],
  ['Banker', 'Ecobank Ghana'],
  ['Lawyer', 'Bentsi-Enchill, Letsa & Ankomah'],
  ['Doctor', 'Korle Bu Teaching Hospital'],
  ['Pharmacist', 'Ernest Chemists'],
  ['Entrepreneur', 'Self-employed'],
  ['Civil Engineer', 'Ghana Highway Authority'],
  ['Marketing Manager', 'MTN Ghana'],
  ['Architect', 'Self-employed'],
  ['Teacher', 'Achimota School'],
  ['Real Estate Agent', 'Devtraco'],
  ['Insurance Broker', 'Enterprise Insurance'],
  ['Procurement Officer', 'Ghana Cocoa Board'],
  ['Journalist', 'Joy FM'],
  ['Nurse', 'Ridge Hospital'],
  ['Data Analyst', 'Vodafone Ghana'],
  ['Fashion Designer', 'Self-employed'],
];
const PREFIXES = ['24', '54', '55', '20', '50', '27', '26', '59'];

interface Staff {
  role: RoleKey | null;
  unit: string;
  first: string;
  last: string;
  gender: 'male' | 'female';
  phone: string;
  email: string;
}

const STAFF: Staff[] = [
  {
    role: 'president',
    unit: 'root',
    first: 'Kwame',
    last: 'Asante',
    gender: 'male',
    phone: '+233240000001',
    email: 'president@demo.chapter-os.app',
  },
  {
    role: 'vice_president',
    unit: 'root',
    first: 'Akosua',
    last: 'Boateng',
    gender: 'female',
    phone: '+233240000002',
    email: 'vp@demo.chapter-os.app',
  },
  {
    role: 'secretary',
    unit: 'root',
    first: 'Efua',
    last: 'Mensah',
    gender: 'female',
    phone: '+233240000003',
    email: 'secretary@demo.chapter-os.app',
  },
  {
    role: 'membership_lead',
    unit: 'Membership',
    first: 'Kofi',
    last: 'Owusu',
    gender: 'male',
    phone: '+233240000004',
    email: 'membership@demo.chapter-os.app',
  },
  {
    role: 'membership_officer',
    unit: 'Follow-up Team',
    first: 'Ama',
    last: 'Darko',
    gender: 'female',
    phone: '+233240000005',
    email: 'officer@demo.chapter-os.app',
  },
  {
    role: 'finance_lead',
    unit: 'Finance',
    first: 'Yaw',
    last: 'Appiah',
    gender: 'male',
    phone: '+233240000006',
    email: 'finance@demo.chapter-os.app',
  },
  {
    role: 'finance_officer',
    unit: 'Finance',
    first: 'Abena',
    last: 'Osei',
    gender: 'female',
    phone: '+233240000007',
    email: 'finance.officer@demo.chapter-os.app',
  },
  {
    role: 'publicity_lead',
    unit: 'Publicity',
    first: 'Selorm',
    last: 'Tetteh',
    gender: 'male',
    phone: '+233240000008',
    email: 'publicity@demo.chapter-os.app',
  },
  {
    role: null,
    unit: '',
    first: 'Nana',
    last: 'Agyeman',
    gender: 'male',
    phone: '+233240000009',
    email: 'member@demo.chapter-os.app',
  },
];

/** FGBMFI › Ghana › Greater Accra, created once and found by slug afterwards. */
async function seedHierarchy(): Promise<string> {
  const chain = [
    { slug: 'fgbmfi', name: 'FGBMFI', level: 'organization' },
    { slug: 'fgbmfi-ghana', name: 'Ghana', level: 'country' },
    { slug: 'fgbmfi-ghana-greater-accra', name: 'Greater Accra', level: 'region' },
  ] as const;
  let parentId: string | null = null;
  for (const t of chain) {
    const existing: { id: string } | null = await prisma.tenant.findUnique({
      where: { slug: t.slug },
    });
    const row: { id: string } =
      existing ??
      (await provisionStructureTenant(prisma, {
        name: t.name,
        slug: t.slug,
        level: t.level,
        parentTenantId: parentId ?? undefined,
      }));
    parentId = row.id;
  }
  // An existing demo chapter from before levels existed gets linked under the region.
  await prisma.tenant.updateMany({
    where: { slug: TENANT_SLUG, parentTenantId: null },
    data: { parentTenantId: parentId },
  });
  return parentId!;
}

async function main() {
  await syncPermissionsAndRoles(prisma);
  console.log('✓ permissions and system roles synced');

  // The organisation above the chapter (DL-031). Idempotent, so it runs before the skip check.
  const regionId = await seedHierarchy();
  console.log('✓ hierarchy FGBMFI › Ghana › Greater Accra');

  if (await prisma.tenant.findUnique({ where: { slug: TENANT_SLUG } })) {
    console.log(
      `Tenant "${TENANT_SLUG}" already exists — skipping demo data (use pnpm db:reset to rebuild).`,
    );
    return;
  }

  const passwordHash = await AuthService.hashPassword(DEMO_PASSWORD);
  const { tenant, root, departments } = await provisionTenant(prisma, {
    name: 'FGBMI Young Executives — Accra',
    slug: TENANT_SLUG,
    level: 'chapter',
    parentTenantId: regionId,
    memberNumberPrefix: 'YEA',
  });
  const tenantId = tenant.id;
  const membership = await prisma.orgUnit.findUniqueOrThrow({
    where: { id: departments.Membership.id },
  });
  const followUpId = crypto.randomUUID();
  await prisma.orgUnit.create({
    data: {
      id: followUpId,
      tenantId,
      parentId: membership.id,
      name: 'Follow-up Team',
      type: 'sub_unit',
      path: `${membership.path}${followUpId}/`,
    },
  });
  const unitIds: Record<string, string> = {
    root: root.id,
    'Follow-up Team': followUpId,
    ...Object.fromEntries(Object.entries(departments).map(([k, v]) => [k, v.id])),
  };

  const today = todayInZone(tenant.timezone);
  const historyStart = addDays(today, -182);
  let n = 0;
  const nextNumber = () => `YEA-${String(++n).padStart(4, '0')}`;

  // Platform super admin (internal use only, no tenant membership).
  await prisma.user.create({
    data: { email: 'admin@demo.chapter-os.app', passwordHash, isPlatformAdmin: true },
  });

  // Staff with logins and role assignments.
  const roles = await prisma.role.findMany({ where: { tenantId: null } });
  const memberIds: string[] = [];
  const staffUserIds: string[] = [];
  for (const s of STAFF) {
    const user = await prisma.user.create({
      data: { email: s.email, phone: s.phone, passwordHash },
    });
    const [job, employer] = pick(JOBS);
    const m = await prisma.member.create({
      data: {
        tenantId,
        userId: user.id,
        memberNumber: nextNumber(),
        firstName: s.first,
        lastName: s.last,
        gender: s.gender,
        phone: s.phone,
        email: s.email,
        profession: job,
        employer,
        joinDate: d(addDays(historyStart, -400)),
        dob: d(
          `19${80 + Math.floor(rand() * 15)}-0${1 + Math.floor(rand() * 9)}-1${Math.floor(rand() * 9)}`,
        ),
      },
    });
    memberIds.push(m.id);
    staffUserIds.push(user.id);
    if (s.role) {
      await prisma.unitAssignment.create({
        data: {
          tenantId,
          memberId: m.id,
          unitId: unitIds[s.unit],
          roleId: roles.find((r) => r.key === s.role)!.id,
          startDate: d(addDays(historyStart, -30)),
        },
      });
    }
  }
  await prisma.orgUnit.update({
    where: { id: departments.Membership.id },
    data: { leadMemberId: memberIds[3] },
  });
  await prisma.orgUnit.update({
    where: { id: departments.Finance.id },
    data: { leadMemberId: memberIds[5] },
  });

  // Ordinary members (no logins).
  const usedPhones = new Set(STAFF.map((s) => s.phone));
  for (let i = 0; i < 52; i++) {
    const gender = rand() < 0.55 ? 'male' : 'female';
    const first = pick(gender === 'male' ? FIRST_M : FIRST_F);
    const last = pick(LAST);
    let phone: string;
    do phone = `+233${pick(PREFIXES)}${String(Math.floor(rand() * 1e7)).padStart(7, '0')}`;
    while (usedPhones.has(phone));
    usedPhones.add(phone);
    const [job, employer] = pick(JOBS);
    const joinedRecently = i >= 46;
    const m = await prisma.member.create({
      data: {
        tenantId,
        memberNumber: nextNumber(),
        firstName: first,
        lastName: last,
        gender,
        phone,
        email: rand() < 0.7 ? `${first}.${last}${i}@example.com`.toLowerCase() : null,
        profession: job,
        employer,
        dob: d(
          `19${78 + Math.floor(rand() * 20)}-${String(1 + Math.floor(rand() * 12)).padStart(2, '0')}-${String(1 + Math.floor(rand() * 28)).padStart(2, '0')}`,
        ),
        joinDate: d(
          joinedRecently ? addDays(today, -40) : addDays(historyStart, -Math.floor(rand() * 900)),
        ),
        status: i % 17 === 16 ? 'inactive' : 'active',
      },
    });
    memberIds.push(m.id);
  }
  await prisma.tenantCounter.create({ data: { tenantId, key: 'member_number', value: n } });

  // Status history, as the app would have written it: registered active on the join date, and
  // for inactive members a later change with a reason.
  const seeded = await prisma.member.findMany({ where: { tenantId } });
  await prisma.membershipStatusHistory.createMany({
    data: seeded.flatMap((m) => {
      const joined = m.joinDate ?? d(historyStart);
      const rows: Prisma.MembershipStatusHistoryCreateManyInput[] = [
        {
          tenantId,
          memberId: m.id,
          fromStatus: null,
          toStatus: 'active',
          effectiveDate: joined,
          reason: 'Registered',
          changedBy: null,
        },
      ];
      if (m.status === 'inactive')
        rows.push({
          tenantId,
          memberId: m.id,
          fromStatus: 'active',
          toStatus: 'inactive',
          effectiveDate: d(addDays(today, -30)),
          reason: 'Has not attended for several months',
          changedBy: null,
        });
      return rows;
    }),
  });
  console.log(`✓ ${memberIds.length} members, with status history`);

  // Meetings: every Monday and last Saturday from 6 months ago to 2 months ahead.
  const until = addDays(today, 60);
  const dates = [
    ...weekdaysBetween(historyStart, until, 1).map((x) => ({ type: 'monday' as const, x })),
    ...lastSaturdaysBetween(historyStart, until).map((x) => ({ type: 'breakfast' as const, x })),
  ];
  const THEMES = [
    'Faith at Work',
    'Kingdom Business',
    'Integrity in Leadership',
    'Purpose and Profit',
    'Testimony Night',
    'Mentoring the Next Generation',
  ];
  const SPEAKERS = [
    'Rev. Dr. Kwesi Ampofo',
    'Mrs. Gladys Ankrah',
    'Bro. Emmanuel Tagoe',
    'Dr. Joyce Aryee',
    'Pastor Nii Lamptey',
  ];
  let attendanceCount = 0;
  // Each member has a stable "commitment" so attendance looks realistic (some regulars, some drifting).
  const commitment = new Map(
    memberIds.map((id, i) => [id, i < STAFF.length ? 0.92 : 0.35 + rand() * 0.6]),
  );
  for (const { type, x } of dates) {
    const past = x <= today;
    const meeting = await prisma.meeting.create({
      data: {
        tenantId,
        type,
        meetingDate: d(x),
        status: past ? 'held' : 'scheduled',
        theme: type === 'breakfast' || rand() < 0.5 ? pick(THEMES) : null,
        speakerName: type === 'breakfast' ? pick(SPEAKERS) : null,
        venue:
          type === 'breakfast' ? 'Movenpick Ambassador Hotel, Accra' : 'FGBMI Secretariat, Osu',
      },
    });
    if (!past || x === today) continue;
    const rows = memberIds
      .filter((id, i) => {
        if (i >= 46 + STAFF.length && x < addDays(today, -40)) return false; // not yet joined
        let p = commitment.get(id)!;
        if (type === 'breakfast') p = Math.min(1, p + 0.1);
        // A few members drift away recently, so the absentee list has realistic content.
        if (i % 9 === 4 && x > addDays(today, -28)) p = 0;
        return rand() < p;
      })
      .map((memberId) => ({
        tenantId,
        meetingId: meeting.id,
        memberId,
        method: 'manual' as const,
        recordedBy: staffUserIds[4],
        checkedInAt: new Date(
          `${x}T${type === 'breakfast' ? '07' : '18'}:${String(Math.floor(rand() * 50) + 5).padStart(2, '0')}:00.000Z`,
        ),
      }));
    await prisma.attendanceRecord.createMany({ data: rows });
    attendanceCount += rows.length;
  }
  console.log(`✓ ${dates.length} meetings, ${attendanceCount} attendance records`);

  // Finance: placeholder categories (the Finance Lead renames or replaces them; Q20). No entries
  // are seeded, so every finance figure on screen comes from something someone recorded.
  await prisma.financeCategory.createMany({
    data: [
      { tenantId, direction: 'income', name: 'Dues banked (placeholder)' },
      { tenantId, direction: 'income', name: 'Breakfast takings (placeholder)' },
      { tenantId, direction: 'income', name: 'Other income (placeholder)' },
      { tenantId, direction: 'expense', name: 'Venue (placeholder)' },
      { tenantId, direction: 'expense', name: 'Catering (placeholder)' },
      { tenantId, direction: 'expense', name: 'Other expenses (placeholder)' },
    ],
    skipDuplicates: true,
  });
  console.log('✓ 6 placeholder finance categories');

  // Subscriptions: placeholder annual plan (real tiers pending open question 2).
  const plan = await prisma.subscriptionPlan.create({
    data: {
      tenantId,
      name: 'Annual dues (placeholder amount)',
      amountMinor: 24000,
      period: 'annual',
    },
  });
  const periodStart = `${today.slice(0, 4)}-01-01`;
  const activeMembers = await prisma.member.findMany({ where: { tenantId, status: 'active' } });
  const financeUser = (
    await prisma.member.findFirstOrThrow({
      where: { tenantId, email: 'finance@demo.chapter-os.app' },
    })
  ).userId!;
  for (const m of activeMembers) {
    const r = rand();
    const paid = r < 0.55 ? 24000 : r < 0.75 ? 12000 : 0;
    const sub = await prisma.memberSubscription.create({
      data: {
        tenantId,
        memberId: m.id,
        planId: plan.id,
        periodStart: d(periodStart),
        periodEnd: d(periodEnd(periodStart, 'annual')),
        amountDueMinor: 24000,
        amountPaidMinor: paid,
        status: paid >= 24000 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      },
    });
    if (paid) {
      await prisma.subscriptionPayment.create({
        data: {
          tenantId,
          memberSubscriptionId: sub.id,
          amountMinor: paid,
          method: rand() < 0.6 ? 'mobile_money' : 'cash',
          reference: rand() < 0.6 ? `MM${Math.floor(rand() * 1e9)}` : null,
          paidAt: new Date(`${addDays(periodStart, Math.floor(rand() * 200))}T10:00:00.000Z`),
          recordedBy: financeUser,
        },
      });
    }
  }
  console.log(`✓ dues for ${activeMembers.length} active members`);

  // Membership cards for about a third of members.
  for (const m of activeMembers.slice(0, 20)) {
    await prisma.membershipCard.create({
      data: {
        tenantId,
        memberId: m.id,
        cardNumber: `${m.memberNumber}-01`,
        qrToken: randomBytes(16).toString('base64url'),
        status: 'issued',
        issuedAt: d(addDays(today, -60)),
      },
    });
  }
  console.log('✓ 20 membership cards issued');

  console.log('\nDemo logins (password for all: %s)', DEMO_PASSWORD);
  console.table([
    { role: 'Platform admin', login: 'admin@demo.chapter-os.app' },
    ...STAFF.map((s) => ({
      role: s.role ?? 'member',
      login: `${s.phone.replace('+233', '0')}  or  ${s.email}`,
    })),
  ]);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
