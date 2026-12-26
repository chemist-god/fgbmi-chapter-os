/**
 * Pure normalisation and validation of spreadsheet rows into member data.
 * Kept free of DB access so it is easy to unit test with messy real-world inputs.
 */
import {
  MEMBER_IMPORT_FIELDS,
  MEMBER_STATUSES,
  MemberImportField,
  normalizePhone,
  toISODate,
} from '@chapter-os/shared';

export interface NormalisedMember {
  memberNumber: string | null;
  firstName: string;
  middleName: string | null;
  lastName: string;
  gender: 'male' | 'female' | null;
  dob: string | null;
  phone: string | null;
  email: string | null;
  profession: string | null;
  professionalCategory: string | null;
  employer: string | null;
  residentialAddress: string | null;
  joinDate: string | null;
  status: (typeof MEMBER_STATUSES)[number];
}

export interface RowResult {
  normalised: NormalisedMember | null;
  errors: string[];
  warnings: string[];
}

const SYNONYMS: Record<MemberImportField, string[]> = {
  memberNumber: ['member number', 'member no', 'membership number', 'member id', 'id no', 'no'],
  fullName: ['name', 'full name', 'fullname', 'member name', 'names'],
  firstName: ['first name', 'firstname', 'given name', 'forename'],
  middleName: ['middle name', 'middlename', 'other names', 'other name'],
  lastName: ['last name', 'lastname', 'surname', 'family name'],
  gender: ['gender', 'sex'],
  dob: ['dob', 'date of birth', 'birthday', 'birth date', 'birthdate'],
  phone: [
    'phone',
    'phone number',
    'mobile',
    'mobile number',
    'telephone',
    'tel',
    'contact',
    'whatsapp',
    'contact number',
  ],
  email: ['email', 'e-mail', 'email address'],
  profession: ['profession', 'occupation', 'job', 'job title', 'title'],
  professionalCategory: ['professional category', 'category', 'industry', 'sector', 'field'],
  employer: ['employer', 'company', 'organisation', 'organization', 'workplace', 'business'],
  residentialAddress: ['address', 'residential address', 'home address', 'residence', 'location'],
  joinDate: ['join date', 'date joined', 'joined', 'membership date', 'date of joining'],
  status: ['status', 'member status'],
};

const simplify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Guess which spreadsheet column maps to which member field. */
export function suggestMapping(
  headers: string[],
): Partial<Record<MemberImportField, string | null>> {
  const mapping: Partial<Record<MemberImportField, string | null>> = {};
  const used = new Set<string>();
  for (const field of MEMBER_IMPORT_FIELDS) {
    const synonyms = SYNONYMS[field].map(simplify);
    const match = headers.find((h) => !used.has(h) && synonyms.includes(simplify(h)));
    if (match) {
      mapping[field] = match;
      used.add(match);
    }
  }
  // A single "name" column only makes sense when there are no separate first/last columns.
  if (mapping.firstName && mapping.lastName) delete mapping.fullName;
  return mapping;
}

/** Parse dates as they appear in Ghanaian spreadsheets: ISO, day-first, or Excel serials. */
export function parseLooseDate(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/))) {
    // Day-first (Ghana convention).
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += y > 30 ? 1900 : 2000;
  } else if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    // Excel serial date (days since 1899-12-30).
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000);
    return toISODate(date);
  } else {
    const t = Date.parse(s);
    if (Number.isNaN(t)) return null;
    return toISODate(new Date(t));
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return null;
  return toISODate(date);
}

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());

export function normaliseMemberRow(
  raw: Record<string, string>,
  mapping: Partial<Record<MemberImportField, string | null>>,
): RowResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const get = (f: MemberImportField) => {
    const col = mapping[f];
    return col ? (raw[col] ?? '').toString().trim() : '';
  };

  let firstName = get('firstName');
  let lastName = get('lastName');
  let middleName = get('middleName');
  if ((!firstName || !lastName) && get('fullName')) {
    const parts = get('fullName').split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      firstName ||= parts[0];
      lastName ||= parts[parts.length - 1];
      middleName ||= parts.slice(1, -1).join(' ');
    } else if (parts.length === 1) {
      firstName ||= parts[0];
    }
  }
  if (!firstName) errors.push('First name is missing');
  if (!lastName) errors.push('Last name is missing');

  const genderRaw = get('gender').toLowerCase();
  let gender: NormalisedMember['gender'] = null;
  if (['m', 'male', 'man', 'mr'].includes(genderRaw)) gender = 'male';
  else if (['f', 'female', 'woman', 'mrs', 'ms', 'miss'].includes(genderRaw)) gender = 'female';
  else if (genderRaw) warnings.push(`Gender "${get('gender')}" not recognised; left empty`);

  const dates: Record<'dob' | 'joinDate', string | null> = { dob: null, joinDate: null };
  for (const f of ['dob', 'joinDate'] as const) {
    const v = get(f);
    if (!v) continue;
    dates[f] = parseLooseDate(v);
    if (!dates[f])
      warnings.push(
        `${f === 'dob' ? 'Date of birth' : 'Join date'} "${v}" not understood; left empty`,
      );
  }

  const phoneRaw = get('phone');
  const phone = normalizePhone(phoneRaw);
  if (phoneRaw && !phone) warnings.push(`Phone "${phoneRaw}" is not valid; left empty`);
  if (!phoneRaw) warnings.push('No phone number (duplicate detection is weaker)');

  let email: string | null = get('email').toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    warnings.push(`Email "${email}" is not valid; left empty`);
    email = null;
  }

  const statusRaw = get('status').toLowerCase();
  let status: NormalisedMember['status'] = 'active';
  if (statusRaw) {
    if ((MEMBER_STATUSES as readonly string[]).includes(statusRaw))
      status = statusRaw as NormalisedMember['status'];
    else warnings.push(`Status "${get('status')}" not recognised; set to active`);
  }

  if (errors.length) return { normalised: null, errors, warnings };
  return {
    normalised: {
      memberNumber: get('memberNumber') || null,
      firstName: titleCase(firstName),
      middleName: middleName ? titleCase(middleName) : null,
      lastName: titleCase(lastName),
      gender,
      dob: dates.dob,
      phone,
      email,
      profession: get('profession') || null,
      professionalCategory: get('professionalCategory') || null,
      employer: get('employer') || null,
      residentialAddress: get('residentialAddress') || null,
      joinDate: dates.joinDate,
      status,
    },
    errors,
    warnings,
  };
}
