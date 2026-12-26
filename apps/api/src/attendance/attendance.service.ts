import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import {
  addDays,
  AttendanceBatchInput,
  AttendanceRow,
  checkInSchema,
  CheckInInput,
  CheckInResult,
  HeatmapDay,
  MemberBasic,
  todayInZone,
  TrendPoint,
  TrendQuery,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AppError, conflict, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { dateIn, dateOut } from '../common/util';
import type { Actor } from '../policy/policy';
import { toBasic } from '../members/member.serializer';
import { CardsService } from '../cards/cards.service';
import { SettingsService } from '../settings/settings.service';

type RecordWithMember = Prisma.AttendanceRecordGetPayload<{ include: { member: true } }>;

const toRow = (r: RecordWithMember): AttendanceRow => ({
  id: r.id,
  meetingId: r.meetingId,
  member: {
    id: r.member.id,
    memberNumber: r.member.memberNumber,
    firstName: r.member.firstName,
    lastName: r.member.lastName,
  },
  checkedInAt: r.checkedInAt.toISOString(),
  method: r.method,
});

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
    private readonly cards: CardsService,
    private readonly settings: SettingsService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async today(actor: Actor) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    return todayInZone(tenant.timezone);
  }

  async list(actor: Actor, meetingId: string): Promise<AttendanceRow[]> {
    const db = this.db(actor);
    if (!(await db.meeting.findUnique({ where: { id: meetingId } }))) throw notFound('Meeting');
    const rows = await db.attendanceRecord.findMany({
      where: { meetingId, deletedAt: null },
      include: { member: true },
      orderBy: { checkedInAt: 'desc' },
    });
    return rows.map(toRow);
  }

  /**
   * Idempotent check-in. Safe to retry and to replay from an offline queue:
   *  - same idempotency key -> returns the original record
   *  - member already present -> returns the existing record
   *  - previously removed by mistake -> restores it
   */
  async checkIn(actor: Actor, meetingId: string, input: CheckInInput): Promise<CheckInResult> {
    const data = checkInSchema.parse(input);
    const db = this.db(actor);
    const include = { member: true } as const;

    if (data.idempotencyKey) {
      const byKey = await db.attendanceRecord.findFirst({
        where: { idempotencyKey: data.idempotencyKey },
        include,
      });
      if (byKey) return { status: 'existing', record: toRow(byKey) };
    }
    const meeting = await db.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) throw notFound('Meeting');
    if (meeting.status === 'cancelled')
      throw conflict('MEETING_CANCELLED', 'This meeting was cancelled');
    const member = await db.member.findFirst({ where: { id: data.memberId, deletedAt: null } });
    if (!member) throw notFound('Member');
    if (member.status === 'archived') throw conflict('MEMBER_ARCHIVED', 'This member is archived');

    const existing = await db.attendanceRecord.findUnique({
      where: { meetingId_memberId: { meetingId, memberId: member.id } },
      include,
    });
    if (existing && !existing.deletedAt) return { status: 'existing', record: toRow(existing) };

    const values = {
      checkedInAt: data.checkedInAt ? new Date(data.checkedInAt) : new Date(),
      method: data.method,
      recordedBy: actor.userId,
      idempotencyKey: data.idempotencyKey ?? null,
    };
    let record: RecordWithMember;
    let status: CheckInResult['status'];
    try {
      if (existing) {
        record = await db.attendanceRecord.update({
          where: { id: existing.id },
          data: { ...values, deletedAt: null },
          include,
        });
        status = 'restored';
      } else {
        record = await db.attendanceRecord.create({
          data: { ...values, tenantId: actor.tenantId!, meetingId, memberId: member.id },
          include,
        });
        status = 'created';
      }
    } catch (e) {
      // Lost a race with a concurrent check-in of the same member: return the winner.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await db.attendanceRecord.findUnique({
          where: { meetingId_memberId: { meetingId, memberId: member.id } },
          include,
        });
        if (winner) return { status: 'existing', record: toRow(winner) };
      }
      throw e;
    }
    if (meeting.status === 'scheduled') {
      await db.meeting.update({ where: { id: meetingId }, data: { status: 'held' } });
    }
    this.events.emit(EVENTS.attendanceRecorded, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: record.id,
      meetingId,
      memberId: member.id,
      method: record.method,
    });
    return { status, record: toRow(record) };
  }

  async checkInByCard(actor: Actor, meetingId: string, qrToken: string, idempotencyKey?: string) {
    const { member } = await this.cards.lookup(actor, qrToken);
    return this.checkIn(actor, meetingId, { memberId: member.id, method: 'qr', idempotencyKey });
  }

  /** Sync endpoint for queued check-ins: each item succeeds or fails independently. */
  async batch(actor: Actor, input: AttendanceBatchInput) {
    const results = [];
    for (const [index, item] of input.items.entries()) {
      try {
        const r = await this.checkIn(actor, item.meetingId, item);
        results.push({ index, ok: true, status: r.status, record: r.record });
      } catch (e) {
        const err =
          e instanceof AppError
            ? { code: e.code, message: e.message }
            : { code: 'INTERNAL', message: 'Failed' };
        results.push({ index, ok: false, error: err });
      }
    }
    return { results };
  }

  async remove(actor: Actor, id: string) {
    const db = this.db(actor);
    const rec = await db.attendanceRecord.findFirst({ where: { id, deletedAt: null } });
    if (!rec) throw notFound('Attendance record');
    await db.$transaction(async (tx) => {
      await tx.attendanceRecord.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.record(tx, actor, {
        action: 'attendance.remove',
        entityType: 'attendance_record',
        entityId: id,
        before: { meetingId: rec.meetingId, memberId: rec.memberId, checkedInAt: rec.checkedInAt },
      });
    });
    return { ok: true };
  }

  // ---------------- analytics ----------------

  /**
   * Members present per meeting. By default it ends yesterday: a meeting happening today is still
   * filling up, and counting it would show a false drop (the live count is on the check-in screen).
   */
  async trend(actor: Actor, q: TrendQuery): Promise<TrendPoint[]> {
    const to = q.to ?? addDays(await this.today(actor), -1);
    const from = q.from ?? addDays(to, -182);
    const db = this.db(actor);
    const meetings = await db.meeting.findMany({
      where: {
        type: q.type,
        status: { not: 'cancelled' },
        meetingDate: { gte: dateIn(from)!, lte: dateIn(to)! },
      },
      orderBy: { meetingDate: 'asc' },
    });
    const counts = await db.attendanceRecord.groupBy({
      by: ['meetingId'],
      where: { meetingId: { in: meetings.map((m) => m.id) }, deletedAt: null },
      _count: { _all: true },
    });
    const byMeeting = new Map(counts.map((c) => [c.meetingId, c._count._all]));
    return meetings.map((m) => ({
      meetingId: m.id,
      date: dateOut(m.meetingDate)!,
      type: m.type,
      members: byMeeting.get(m.id) ?? 0,
      visitors: 0, // populated once Module D (visitors) lands
    }));
  }

  /**
   * Active members who missed each of the last N Monday meetings. Only meetings before today
   * count, so people who simply have not arrived yet tonight are not flagged.
   */
  /** Members who missed the last N Monday meetings; N defaults to the chapter's setting. */
  async absentees(actor: Actor, requested?: number) {
    const consecutive =
      requested ?? (await this.settings.get(actor.tenantId!, 'attendance.absentee_threshold'));
    const today = await this.today(actor);
    const db = this.db(actor);
    const meetings = await db.meeting.findMany({
      where: { type: 'monday', status: { not: 'cancelled' }, meetingDate: { lt: dateIn(today)! } },
      orderBy: { meetingDate: 'desc' },
      take: consecutive,
    });
    if (meetings.length < consecutive)
      return { consecutive, meetings: meetings.map((m) => dateOut(m.meetingDate)), members: [] };
    const earliest = meetings[meetings.length - 1].meetingDate;
    const members = await db.member.findMany({
      where: {
        status: 'active',
        deletedAt: null,
        OR: [{ joinDate: null }, { joinDate: { lte: earliest } }],
        attendance: { none: { meetingId: { in: meetings.map((m) => m.id) }, deletedAt: null } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const last = await db.attendanceRecord.findMany({
      where: { memberId: { in: members.map((m) => m.id) }, deletedAt: null },
      include: { meeting: true },
      orderBy: { meeting: { meetingDate: 'desc' } },
      distinct: ['memberId'],
    });
    const lastSeen = new Map(last.map((r) => [r.memberId, dateOut(r.meeting.meetingDate)]));
    return {
      consecutive,
      meetings: meetings.map((m) => dateOut(m.meetingDate)),
      members: members.map((m): MemberBasic & { lastAttended: string | null } => ({
        ...toBasic(m),
        lastAttended: lastSeen.get(m.id) ?? null,
      })),
    };
  }

  /** GitHub-style calendar data: one entry per held meeting in the year, attended or not. */
  async heatmap(actor: Actor, memberId: string, year?: number): Promise<HeatmapDay[]> {
    const today = await this.today(actor);
    const y = year ?? Number(today.slice(0, 4));
    const end = `${y}-12-31` < today ? `${y}-12-31` : today;
    const db = this.db(actor);
    const member = await db.member.findFirst({ where: { id: memberId, deletedAt: null } });
    if (!member) throw notFound('Member');
    const meetings = await db.meeting.findMany({
      where: {
        status: { not: 'cancelled' },
        meetingDate: { gte: dateIn(`${y}-01-01`)!, lte: dateIn(end)! },
      },
      orderBy: { meetingDate: 'asc' },
    });
    const attended = await db.attendanceRecord.findMany({
      where: { memberId, deletedAt: null, meetingId: { in: meetings.map((m) => m.id) } },
      select: { meetingId: true },
    });
    const set = new Set(attended.map((a) => a.meetingId));
    return meetings.map((m) => ({
      date: dateOut(m.meetingDate)!,
      meetingId: m.id,
      type: m.type,
      attended: set.has(m.id),
    }));
  }
}
