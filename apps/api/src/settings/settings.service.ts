import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CHAPTER_SETTINGS,
  CHAPTER_SETTING_KEYS,
  ChapterSettingKey,
  ChapterSettings,
  defaultChapterSettings,
  SettingsUpdateInput,
  settingsUpdateSchema,
  SettingsView,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { notFound } from '../common/errors';
import type { Tx } from '../prisma/tenant-scope';
import type { Actor } from '../policy/policy';
import {
  recomputeAllSubscriptionStatuses,
  recomputeAllTicketStatuses,
} from '../common/obligations';

const isKey = (k: string): k is ChapterSettingKey => k in CHAPTER_SETTINGS;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Every setting for a chapter: stored values over catalogue defaults. A stored value that no
   * longer passes its schema (the catalogue tightened) falls back to the default.
   * Inside a transaction pass `tx`: a second pooled connection could deadlock a busy pool.
   */
  async getAll(tenantId: string, tx?: Tx): Promise<ChapterSettings> {
    const rows = await (tx ?? this.prisma.forTenant(tenantId)).chapterSetting.findMany({
      where: { tenantId },
    });
    const out = defaultChapterSettings() as Record<ChapterSettingKey, unknown>;
    for (const row of rows) {
      if (!isKey(row.key)) continue;
      const parsed = CHAPTER_SETTINGS[row.key].schema.safeParse(row.value);
      if (parsed.success) out[row.key] = parsed.data;
    }
    return out as ChapterSettings;
  }

  async get<K extends ChapterSettingKey>(
    tenantId: string,
    key: K,
    tx?: Tx,
  ): Promise<ChapterSettings[K]> {
    return (await this.getAll(tenantId, tx))[key];
  }

  async view(actor: Actor): Promise<SettingsView> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: actor.tenantId! } });
    if (!tenant) throw notFound('Chapter');
    // Walk up the hierarchy (FGBMFI → country → region → chapter). Depth is at most 4.
    const chain: SettingsView['chapter']['hierarchy'] = [];
    let parentId = tenant.parentTenantId;
    while (parentId && chain.length < 8) {
      const p = await this.prisma.tenant.findUnique({ where: { id: parentId } });
      if (!p) break;
      chain.unshift({ id: p.id, name: p.name, level: p.level });
      parentId = p.parentTenantId;
    }
    chain.push({ id: tenant.id, name: tenant.name, level: tenant.level });
    return {
      chapter: {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        timezone: tenant.timezone,
        currency: tenant.currency,
        memberNumberPrefix: tenant.memberNumberPrefix,
        hierarchy: chain,
      },
      settings: await this.getAll(tenant.id),
    };
  }

  async update(actor: Actor, input: SettingsUpdateInput): Promise<SettingsView> {
    const changes = settingsUpdateSchema.parse(input) as Partial<ChapterSettings>;
    const before = await this.getAll(actor.tenantId!);
    const keys = CHAPTER_SETTING_KEYS.filter(
      (k) => changes[k] !== undefined && changes[k] !== before[k],
    );
    if (keys.length) {
      await this.prisma.forTenant(actor.tenantId!).$transaction(async (tx) => {
        for (const key of keys) {
          const value = changes[key] as Prisma.InputJsonValue;
          await tx.chapterSetting.upsert({
            where: { tenantId_key: { tenantId: actor.tenantId!, key } },
            create: { tenantId: actor.tenantId!, key, value, updatedBy: actor.userId },
            update: { value, updatedBy: actor.userId },
          });
        }
        // Cached dues statuses depend on this rule: recompute them in the same transaction.
        if (keys.includes('payments.require_verification')) {
          const on = changes['payments.require_verification']!;
          await recomputeAllSubscriptionStatuses(tx, actor.tenantId!, on);
          await recomputeAllTicketStatuses(tx, actor.tenantId!, on);
        }
        await this.audit.record(tx, actor, {
          action: 'settings.update',
          entityType: 'chapter_settings',
          entityId: actor.tenantId!,
          before: Object.fromEntries(keys.map((k) => [k, before[k]])),
          after: Object.fromEntries(keys.map((k) => [k, changes[k]])),
        });
      });
    }
    return this.view(actor);
  }
}
