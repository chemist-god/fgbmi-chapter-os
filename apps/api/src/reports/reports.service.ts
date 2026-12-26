import { Injectable, StreamableFile } from '@nestjs/common';
import {
  REPORT_FORMATS,
  REPORT_KEYS,
  REPORTS,
  ReportCatalogueEntry,
  ReportColumn,
  ReportFormat,
  ReportKey,
  ReportResult,
  todayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { AppError, forbidden, notFound } from '../common/errors';
import { Actor, can } from '../policy/policy';
import { MAX_REPORT_ROWS, RUNNERS } from './runners';
import { renderCsv, renderXlsx } from './render';

/** JSON is for the on-screen preview; files carry the whole report. */
export const JSON_PREVIEW_ROWS = 200;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Columns this actor may see: personal-data columns need members.read_pii. */
  private columns(actor: Actor, key: ReportKey): ReportColumn[] {
    const pii = can(actor, 'members.read_pii');
    return (REPORTS[key].columns as readonly ReportColumn[]).filter((c) => pii || !c.pii);
  }

  catalogue(actor: Actor): ReportCatalogueEntry[] {
    return REPORT_KEYS.filter((k) => can(actor, REPORTS[k].permission)).map((key) => ({
      key,
      title: REPORTS[key].title,
      description: REPORTS[key].description,
      filterFields: [...REPORTS[key].filterFields],
      columns: this.columns(actor, key),
    }));
  }

  async run(actor: Actor, key: string, query: Record<string, unknown>) {
    if (!(REPORT_KEYS as string[]).includes(key)) throw notFound('Report');
    const k = key as ReportKey;
    const def = REPORTS[k];
    if (!can(actor, def.permission)) throw forbidden();

    const { format: rawFormat = 'json', ...rawFilters } = query;
    if (!REPORT_FORMATS.includes(rawFormat as ReportFormat))
      throw validation([{ path: 'format', message: `Use one of ${REPORT_FORMATS.join(', ')}` }]);
    const format = rawFormat as ReportFormat;
    // Empty query values (?status=) mean "no filter".
    const cleaned = Object.fromEntries(Object.entries(rawFilters).filter(([, v]) => v !== ''));
    const parsed = def.filters.safeParse(cleaned);
    if (!parsed.success)
      throw validation(
        parsed.error.issues.map((i) => ({
          path: i.path.join('.') || String((i as { keys?: string[] }).keys?.[0] ?? ''),
          message: i.message,
        })),
      );
    const filters = parsed.data as Record<string, string | undefined>;
    if (filters.from && filters.to && filters.from > filters.to)
      throw validation([{ path: 'to', message: '"to" must not be before "from"' }]);

    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const settings = await this.settings.getAll(tenant.id);
    const db = this.prisma.forTenant(tenant.id);
    const run = RUNNERS[k] as (
      d: typeof db,
      c: { tenant: typeof tenant; settings: typeof settings; actor: Actor },
      f: unknown,
    ) => Promise<Record<string, string | number | null>[]>;
    const rows = await run(db, { tenant, settings, actor }, filters);
    if (rows.length > MAX_REPORT_ROWS)
      throw new AppError(
        413,
        'REPORT_TOO_LARGE',
        `More than ${MAX_REPORT_ROWS} rows; narrow the filters (for example a shorter date range)`,
      );
    const columns = this.columns(actor, k);

    // Every run is audited: who ran what, with which filters, and how many rows left the system.
    await db.$transaction((tx) =>
      this.audit.record(tx, actor, {
        action: 'report.run',
        entityType: 'report',
        entityId: tenant.id,
        after: {
          report: k,
          format,
          filters,
          rows: rows.length,
          columns: columns.map((c) => c.key),
        },
      }),
    );

    // Keep only permitted columns in every format.
    const visible = rows.map((r) =>
      Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? null])),
    );
    const fileName = `${k}-${todayInZone(tenant.timezone)}`;
    if (format === 'csv')
      return new StreamableFile(Buffer.from(renderCsv(columns, visible, tenant.timezone), 'utf8'), {
        type: 'text/csv; charset=utf-8',
        disposition: `attachment; filename="${fileName}.csv"`,
      });
    if (format === 'xlsx')
      return new StreamableFile(
        await renderXlsx(def.title, columns, visible, tenant.timezone, tenant.currency),
        {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          disposition: `attachment; filename="${fileName}.xlsx"`,
        },
      );
    const result: ReportResult = {
      key: k,
      title: def.title,
      generatedAt: new Date().toISOString(),
      columns,
      rows: visible.slice(0, JSON_PREVIEW_ROWS),
      total: visible.length,
      truncated: visible.length > JSON_PREVIEW_ROWS,
    };
    return result;
  }
}

const validation = (details: { path: string; message: string }[]) =>
  new AppError(400, 'VALIDATION_ERROR', 'Some filters are invalid', details);
