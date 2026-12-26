/**
 * Quote a CSV cell, and defuse values a spreadsheet would run as a formula (CSV injection).
 * Plain numbers such as +233241234567 or -12.50 pass unchanged: they can't execute anything.
 */
export function csvCell(v: string | number | null | undefined): string {
  let text = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?\d[\d.\s]*$/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export const csvLine = (cells: (string | number | null | undefined)[]) =>
  cells.map(csvCell).join(',');
