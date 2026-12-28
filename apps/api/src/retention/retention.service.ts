import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { FilesService } from '../files/files.service';
import { PrismaService } from '../prisma/prisma.service';

/** Retention periods (DL-078; docs/PRIVACY_AND_RETENTION.md). Defaults pending Q28. */
export const RETENTION = {
  /** Sessions, which hold IP address and browser, after they expire or are revoked. */
  sessionDays: 90,
  /** Failed-login records (hashed identifiers), whatever their outcome. */
  loginFailureHours: 24,
  /** Raw spreadsheet rows after an import is committed or undone; unfinished imports are deleted. */
  importRowDays: 30,
} as const;

const DAY_MS = 86_400_000;

export interface PurgeResult {
  sessions: number;
  loginFailures: number;
  importRowsCleared: number;
  abandonedImports: number;
  /** Deleted files whose bytes could not be removed at the time and now are. */
  filesRemoved: number;
}

/**
 * Deletes data past its retention period, across all chapters. Runs once a day in the API
 * (not under tests) and on demand with `pnpm --filter @chapter-os/api db:purge`.
 */
@Injectable()
export class RetentionService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly log = new Logger('Retention');

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.RETENTION_JOB === 'off') return;
    const run = () =>
      this.purge().then(
        (r) => this.log.log(`purged ${JSON.stringify(r)}`),
        (e: unknown) => this.log.error(`purge failed: ${String(e)}`),
      );
    // First run shortly after start, then daily.
    this.timer = setTimeout(() => {
      void run();
      this.timer = setInterval(() => void run(), DAY_MS);
      this.timer.unref();
    }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }

  async purge(now = new Date()): Promise<PurgeResult> {
    const ago = (ms: number) => new Date(now.getTime() - ms);
    const sessionCut = ago(RETENTION.sessionDays * DAY_MS);
    const importCut = ago(RETENTION.importRowDays * DAY_MS);
    const [sessions, loginFailures, importRowsCleared, abandonedImports] = await Promise.all([
      this.prisma.session.deleteMany({
        where: { OR: [{ expiresAt: { lt: sessionCut } }, { revokedAt: { lt: sessionCut } }] },
      }),
      this.prisma.loginFailure.deleteMany({
        where: { createdAt: { lt: ago(RETENTION.loginFailureHours * 3_600_000) } },
      }),
      this.prisma.$executeRaw`
        UPDATE import_rows r SET raw = '{}'::jsonb, normalised = NULL
        FROM imports i
        WHERE r.import_id = i.id AND r.raw <> '{}'::jsonb
          AND COALESCE(i.reverted_at, i.committed_at) < ${importCut}`,
      this.prisma.import.deleteMany({
        where: { status: { in: ['uploaded', 'previewed'] }, createdAt: { lt: importCut } },
      }),
    ]);
    const filesRemoved = await this.files.removeDeletedBytes();
    return {
      sessions: sessions.count,
      loginFailures: loginFailures.count,
      importRowsCleared,
      abandonedImports: abandonedImports.count,
      filesRemoved,
    };
  }
}
