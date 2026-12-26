import { Injectable } from '@nestjs/common';
import { Meeting, Prisma } from '@prisma/client';
import {
  GenerateScheduleInput,
  lastSaturdaysBetween,
  meetingCreateSchema,
  MeetingCreateInput,
  MeetingListQuery,
  MeetingRow,
  MeetingUpdateInput,
  Paginated,
  weekdaysBetween,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { conflict, notFound } from '../common/errors';
import { dateIn, dateOut, diff, paginate } from '../common/util';
import type { Actor } from '../policy/policy';

export const toMeetingRow = (m: Meeting, attendanceCount?: number): MeetingRow => ({
  id: m.id,
  type: m.type,
  meetingDate: dateOut(m.meetingDate)!,
  theme: m.theme,
  speakerName: m.speakerName,
  venue: m.venue,
  status: m.status,
  ...(attendanceCount !== undefined ? { attendanceCount } : {}),
});

@Injectable()
export class MeetingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  async list(actor: Actor, q: MeetingListQuery): Promise<Paginated<MeetingRow>> {
    const where: Prisma.MeetingWhereInput = {
      type: q.type,
      meetingDate: {
        gte: q.from ? dateIn(q.from)! : undefined,
        lte: q.to ? dateIn(q.to)! : undefined,
      },
    };
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.meeting.findMany({
        where,
        orderBy: { meetingDate: 'desc' },
        include: { _count: { select: { attendance: { where: { deletedAt: null } } } } },
        ...paginate(q.page, q.pageSize),
      }),
      db.meeting.count({ where }),
    ]);
    return {
      data: rows.map((m) => toMeetingRow(m, m._count.attendance)),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async get(actor: Actor, id: string) {
    const m = await this.db(actor).meeting.findUnique({
      where: { id },
      include: { _count: { select: { attendance: { where: { deletedAt: null } } } } },
    });
    if (!m) throw notFound('Meeting');
    return toMeetingRow(m, m._count.attendance);
  }

  async create(actor: Actor, input: MeetingCreateInput) {
    const data = meetingCreateSchema.parse(input);
    const db = this.db(actor);
    const clash = await db.meeting.findFirst({
      where: { type: data.type, meetingDate: dateIn(data.meetingDate)! },
    });
    if (clash)
      throw conflict(
        'MEETING_EXISTS',
        `A ${data.type} meeting already exists on ${data.meetingDate}`,
        { meetingId: clash.id },
      );
    return db.$transaction(async (tx) => {
      const m = await tx.meeting.create({
        data: { ...data, meetingDate: dateIn(data.meetingDate)!, tenantId: actor.tenantId! },
      });
      await this.audit.record(tx, actor, {
        action: 'meeting.create',
        entityType: 'meeting',
        entityId: m.id,
        after: m,
      });
      return toMeetingRow(m);
    });
  }

  async update(actor: Actor, id: string, input: MeetingUpdateInput) {
    const db = this.db(actor);
    const before = await db.meeting.findUnique({ where: { id } });
    if (!before) throw notFound('Meeting');
    const parsed = meetingCreateSchema.partial().parse(input);
    const data: Prisma.MeetingUpdateInput = {
      ...parsed,
      meetingDate: parsed.meetingDate ? dateIn(parsed.meetingDate)! : undefined,
    };
    return db.$transaction(async (tx) => {
      const m = await tx.meeting.update({ where: { id }, data });
      const d = diff(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (d.changed)
        await this.audit.record(tx, actor, {
          action: 'meeting.update',
          entityType: 'meeting',
          entityId: id,
          ...d,
        });
      return toMeetingRow(m);
    });
  }

  /** Every Monday plus the last Saturday of each month (breakfast). Skips dates that exist. */
  async generateSchedule(actor: Actor, input: GenerateScheduleInput) {
    const mondays = weekdaysBetween(input.from, input.to, 1).map((d) => ({
      type: 'monday' as const,
      d,
    }));
    const breakfasts = lastSaturdaysBetween(input.from, input.to).map((d) => ({
      type: 'breakfast' as const,
      d,
    }));
    const all = [...mondays, ...breakfasts];
    const db = this.db(actor);
    const result = await db.meeting.createMany({
      data: all.map(({ type, d }) => ({
        tenantId: actor.tenantId!,
        type,
        meetingDate: dateIn(d)!,
      })),
      skipDuplicates: true,
    });
    await db.$transaction((tx) =>
      this.audit.record(tx, actor, {
        action: 'meeting.generate_schedule',
        entityType: 'tenant',
        entityId: actor.tenantId!,
        after: { ...input, created: result.count },
      }),
    );
    return {
      created: result.count,
      skipped: all.length - result.count,
      mondays: mondays.length,
      breakfasts: breakfasts.length,
    };
  }
}
