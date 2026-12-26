import ExcelJS from 'exceljs';
import type { ReportColumn } from '@chapter-os/shared';
import { csvLine } from '../common/csv';
import type { ReportRow } from './runners';

/** "2026-12-14 09:05" in the chapter's time zone, for files people read. */
export function localDateTime(iso: string, timeZone: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Money stays integer minor units in JSON; files show major units with two decimals. */
const cellText = (c: ReportColumn, v: ReportRow[string], tz: string) => {
  if (v === null || v === undefined) return '';
  if (c.type === 'money') return (Number(v) / 100).toFixed(2);
  if (c.type === 'datetime') return localDateTime(String(v), tz);
  return v;
};

export function renderCsv(columns: ReportColumn[], rows: ReportRow[], tz: string): string {
  const lines = [csvLine(columns.map((c) => c.header))];
  for (const r of rows) lines.push(csvLine(columns.map((c) => cellText(c, r[c.key], tz))));
  // BOM so Excel opens UTF-8 names (Kwabena, Adjoa, Ɔ…) correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}

export async function renderXlsx(
  title: string,
  columns: ReportColumn[],
  rows: ReportRow[],
  tz: string,
  currency: string,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = new Date();
  const ws = wb.addWorksheet(title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.type === 'money' ? `${c.header} (${currency})` : c.header,
    key: c.key,
    width: Math.min(40, Math.max(12, c.header.length + 4)),
    style:
      c.type === 'money'
        ? { numFmt: '#,##0.00' }
        : c.type === 'date'
          ? { numFmt: 'yyyy-mm-dd' }
          : {},
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow(
      Object.fromEntries(
        columns.map((c) => {
          const v = r[c.key];
          if (v === null || v === undefined) return [c.key, null];
          if (c.type === 'money') return [c.key, Number(v) / 100];
          // Dates as real dates (UTC midnight = the calendar day), sortable in Excel.
          if (c.type === 'date') return [c.key, new Date(`${v}T00:00:00Z`)];
          if (c.type === 'datetime') return [c.key, localDateTime(String(v), tz)];
          return [c.key, v];
        }),
      ),
    );
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
