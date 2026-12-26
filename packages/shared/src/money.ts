/** Money is always integer minor units (pesewas for GHS). Never use floats for stored amounts. */

export function toMinor(major: string | number): number {
  const s = typeof major === 'number' ? major.toFixed(2) : major.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid amount: ${major}`);
  const negative = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return negative ? -minor : minor;
}

export function formatMoney(minor: number, currency = 'GHS'): string {
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100).toLocaleString('en-GH');
  const frac = String(abs % 100).padStart(2, '0');
  const symbol = currency === 'GHS' ? 'GH₵' : `${currency} `;
  return `${negative ? '-' : ''}${symbol}${whole}.${frac}`;
}
