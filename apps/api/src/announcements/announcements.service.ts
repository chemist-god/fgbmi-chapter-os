import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Announcement, Prisma } from '@prisma/client';
import type {
  AnnouncementCreateInput,
  AnnouncementListQuery,
  AnnouncementPublishInput,
  AnnouncementRow,
  AnnouncementUpdateInput,
  Paginated,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { badRequest, conflict, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { diff, paginate } from '../common/util';
import { can, type Actor } from '../policy/policy';

/** A publish time this far in the past is taken as "now" (clock drift between phone and server). */
const PUBLISH_LEEWAY_MS = 5 * 60_000;

/**
 * Announcements (Brief-2 Module 13; DL-049, DL-074). Members read what is published for them; the
 * Secretary writes, publishes and archives. Plain text only; no push, SMS or email.
 */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  /** "Staff" means anyone holding a role in a department or team (DL-074). */
  private isStaff(actor: Actor) {
    return actor.grants.length > 0;
  }

  /** What the caller may read now: published, due, and for their audience. */
  feedWhere(actor: Actor, now = new Date()): Prisma.AnnouncementWhereInput {
    return {
      status: 'published',
      publishAt: { lte: now },
      audience: this.isStaff(actor) ? undefined : 'all_members',
    };
  }

  private async toRows(actor: Actor, rows: Announcement[]): Promise<AnnouncementRow[]> {
    const ids = [...new Set(rows.map((r) => r.createdBy))];
    const members = ids.length
      ? await this.db(actor).member.findMany({ where: { userId: { in: ids } } })
      : [];
    const names = new Map(members.map((m) => [m.userId!, `${m.firstName} ${m.lastName}`]));
    const now = Date.now();
    return rows.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      audience: a.audience,
      status: a.status,
      publishAt: a.publishAt?.toISOString() ?? null,
      scheduled: a.status === 'published' && !!a.publishAt && a.publishAt.getTime() > now,
      archivedAt: a.archivedAt?.toISOString() ?? null,
      author: names.get(a.createdBy) ?? null,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    }));
  }

  async list(actor: Actor, q: AnnouncementListQuery): Promise<Paginated<AnnouncementRow>> {
    let where: Prisma.AnnouncementWhereInput;
    if (q.view === 'manage') {
      if (!can(actor, 'announcements.manage')) throw forbidden();
      where = { status: q.status };
    } else where = this.feedWhere(actor);
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.announcement.findMany({
        where,
        orderBy:
          q.view === 'manage'
            ? [{ updatedAt: 'desc' }]
            : [{ publishAt: 'desc' }, { createdAt: 'desc' }],
        ...paginate(q.page, q.pageSize),
      }),
      db.announcement.count({ where }),
    ]);
    return {
      data: await this.toRows(actor, rows),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  /** The newest few in the caller's feed, for the member dashboard. */
  async latest(actor: Actor, take: number) {
    const rows = await this.db(actor).announcement.findMany({
      where: this.feedWhere(actor),
      orderBy: [{ publishAt: 'desc' }, { createdAt: 'desc' }],
      take,
    });
    return this.toRows(actor, rows);
  }

  /** Managers see any announcement; others only those in their feed (404 otherwise). */
  private async findVisible(actor: Actor, id: string) {
    const a = await this.db(actor).announcement.findFirst({
      where: can(actor, 'announcements.manage') ? { id } : { AND: [{ id }, this.feedWhere(actor)] },
    });
    if (!a) throw notFound('Announcement');
    return a;
  }

  async get(actor: Actor, id: string) {
    return (await this.toRows(actor, [await this.findVisible(actor, id)]))[0];
  }

  async create(actor: Actor, input: AnnouncementCreateInput) {
    const created = await this.db(actor).$transaction(async (tx) => {
      const a = await tx.announcement.create({
        data: {
          tenantId: actor.tenantId!,
          title: input.title,
          body: input.body,
          audience: input.audience ?? 'all_members',
          createdBy: actor.userId,
        },
      });
      await this.audit.record(tx, actor, {
        action: 'announcement.create',
        entityType: 'announcement',
        entityId: a.id,
        after: { title: a.title, audience: a.audience },
      });
      return a;
    });
    return (await this.toRows(actor, [created]))[0];
  }

  /** Drafts and published notices can be edited (audited); archived ones cannot. */
  async update(actor: Actor, id: string, input: AnnouncementUpdateInput) {
    const db = this.db(actor);
    const before = await db.announcement.findUnique({ where: { id } });
    if (!before) throw notFound('Announcement');
    if (before.status === 'archived')
      throw conflict('ANNOUNCEMENT_ARCHIVED', 'An archived announcement cannot be edited');
    const updated = await db.$transaction(async (tx) => {
      const res = await tx.announcement.updateMany({
        where: { id, status: before.status, updatedAt: before.updatedAt },
        data: input,
      });
      if (res.count !== 1)
        throw conflict('ANNOUNCEMENT_CHANGED', 'The announcement was changed meanwhile; reload it');
      const changes = diff(
        { title: before.title, body: before.body, audience: before.audience },
        input as Record<string, unknown>,
      );
      await this.audit.record(tx, actor, {
        action: 'announcement.update',
        entityType: 'announcement',
        entityId: id,
        before: { ...changes.before, status: before.status },
        after: changes.after,
      });
      return tx.announcement.findUniqueOrThrow({ where: { id } });
    });
    return (await this.toRows(actor, [updated]))[0];
  }

  async publish(actor: Actor, id: string, input: AnnouncementPublishInput) {
    const now = new Date();
    let publishAt = input.publishAt ? new Date(input.publishAt) : now;
    if (publishAt.getTime() < now.getTime() - PUBLISH_LEEWAY_MS)
      throw badRequest('PUBLISH_IN_PAST', 'Choose a publish time from now on');
    if (publishAt < now) publishAt = now;
    const db = this.db(actor);
    const updated = await db.$transaction(async (tx) => {
      const res = await tx.announcement.updateMany({
        where: { id, status: 'draft' },
        data: { status: 'published', publishAt, publishedBy: actor.userId },
      });
      if (res.count !== 1) {
        const a = await tx.announcement.findUnique({ where: { id } });
        if (!a) throw notFound('Announcement');
        throw conflict('NOT_A_DRAFT', 'Only a draft can be published');
      }
      await this.audit.record(tx, actor, {
        action: 'announcement.publish',
        entityType: 'announcement',
        entityId: id,
        after: { publishAt: publishAt.toISOString() },
      });
      return tx.announcement.findUniqueOrThrow({ where: { id } });
    });
    this.events.emit(EVENTS.announcementPublished, {
      tenantId: actor.tenantId!,
      actorUserId: actor.userId,
      entityId: id,
      audience: updated.audience,
      publishAt: publishAt.toISOString(),
    });
    return (await this.toRows(actor, [updated]))[0];
  }

  /** Hides a notice (or drops a draft). Final: archived announcements stay as a record. */
  async archive(actor: Actor, id: string) {
    const db = this.db(actor);
    const updated = await db.$transaction(async (tx) => {
      const res = await tx.announcement.updateMany({
        where: { id, status: { not: 'archived' } },
        data: { status: 'archived', archivedAt: new Date() },
      });
      if (res.count !== 1) {
        const a = await tx.announcement.findUnique({ where: { id } });
        if (!a) throw notFound('Announcement');
        throw conflict('ALREADY_ARCHIVED', 'This announcement is already archived');
      }
      await this.audit.record(tx, actor, {
        action: 'announcement.archive',
        entityType: 'announcement',
        entityId: id,
      });
      return tx.announcement.findUniqueOrThrow({ where: { id } });
    });
    return (await this.toRows(actor, [updated]))[0];
  }
}
