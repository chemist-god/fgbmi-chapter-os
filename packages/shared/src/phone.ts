import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

/**
 * Normalise a phone number to E.164. Ghana is the default region, so `024 123 4567`,
 * `+233 24 123 4567` and `233241234567` all become `+233241234567`. Returns null if invalid.
 */
export function normalizePhone(
  input: string | null | undefined,
  defaultCountry = 'GH',
): string | null {
  if (!input) return null;
  let raw = String(input).trim();
  if (!raw) return null;
  // Spreadsheets often drop the leading "+" from international numbers.
  if (/^233\d{9}$/.test(raw.replace(/\D/g, ''))) raw = '+' + raw.replace(/\D/g, '');
  // Or drop the leading zero of a local Ghana number (Excel stores 0241234567 as 241234567).
  if (defaultCountry === 'GH' && /^[2-5]\d{8}$/.test(raw.replace(/\D/g, '')))
    raw = '0' + raw.replace(/\D/g, '');
  const parsed = parsePhoneNumberFromString(raw, defaultCountry as never);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

export function looksLikeEmail(identifier: string): boolean {
  return identifier.includes('@');
}
