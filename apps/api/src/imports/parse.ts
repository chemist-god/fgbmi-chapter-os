import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { toISODate } from '@chapter-os/shared';
import { badRequest } from '../common/errors';

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export const MAX_IMPORT_ROWS = 5000;

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return toISODate(value);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('text' in value) return String(value.text);
    if ('result' in value) return cellToString(value.result as ExcelJS.CellValue);
    if ('error' in value) return '';
  }
  return String(value).trim();
}

function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base} (${n + 1})` : base;
  });
}

export async function parseSpreadsheet(fileName: string, buffer: Buffer): Promise<ParsedSheet> {
  const lower = fileName.toLowerCase();
  let sheet: ParsedSheet;
  if (lower.endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const result = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
    const [head = [], ...body] = result.data;
    const headers = uniqueHeaders(head);
    sheet = {
      headers,
      rows: body.map((cells) =>
        Object.fromEntries(headers.map((h, i) => [h, (cells[i] ?? '').trim()])),
      ),
    };
  } else if (lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw badRequest('INVALID_FILE', 'Could not read this Excel file');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw badRequest('INVALID_FILE', 'The workbook has no sheets');
    const all: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const values: string[] = [];
      for (let c = 1; c <= ws.columnCount; c++) values.push(cellToString(row.getCell(c).value));
      if (values.some((v) => v !== '')) all.push(values);
    });
    const [head = [], ...body] = all;
    const headers = uniqueHeaders(head);
    sheet = {
      headers,
      rows: body.map((cells) => Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? '']))),
    };
  } else {
    throw badRequest('UNSUPPORTED_FILE', 'Upload a .csv or .xlsx file');
  }
  if (sheet.headers.length === 0 || sheet.rows.length === 0) {
    throw badRequest('EMPTY_FILE', 'The file has no data rows');
  }
  if (sheet.rows.length > MAX_IMPORT_ROWS) {
    throw badRequest('TOO_MANY_ROWS', `At most ${MAX_IMPORT_ROWS} rows per import`);
  }
  return sheet;
}
