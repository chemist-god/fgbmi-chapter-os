import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Prisma } from '@prisma/client';
import {
  addDays,
  auditQuery,
  AuditQuery,
  AuditLogRow,
  Paginated,
  startOfDayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentActor, RequirePermission } from '../policy/decorators';
import type { Actor } from '../policy/policy';
import { ApiZodQuery, ZQuery } from '../common/zod';
import { badRequest } from '../common/errors';
import { paginate } from '../common/util';

@ApiTags('audit')
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermission('audit.read')
  @ApiZodQuery(auditQuery)
  async list(
    @CurrentActor() actor: Actor,
    @ZQuery(auditQuery) q: AuditQuery,
  ): Promise<Paginated<AuditLogRow>> {
    if (q.from && q.to && q.from > q.to)
      throw badRequest('VALIDATION_ERROR', '"to" must not be before "from"');
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const where: Prisma.AuditLogWhereInput = {
      entityType: q.entityType,
      entityId: q.entityId,
      actorUserId: q.actorUserId,
      ...(q.action
        ? q.action.endsWith('.')
          ? { action: { startsWith: q.action } }
          : { action: q.action }
        : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: startOfDayInZone(q.from, tenant.timezone) } : {}),
              ...(q.to ? { lt: startOfDayInZone(addDays(q.to, 1), tenant.timezone) } : {}),
            },
          }
        : {}),
    };
    const db = this.prisma.forTenant(actor.tenantId!);
    const [rows, total] = await Promise.all([
      db.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...paginate(q.page, q.pageSize),
      }),
      db.auditLog.count({ where }),
    ]);
    // Name the people behind the logins, from this chapter's member records only.
    const userIds = [...new Set(rows.map((r) => r.actorUserId).filter(Boolean))] as string[];
    const members = await db.member.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, userId: true, firstName: true, lastName: true },
    });
    const byUser = new Map(members.map((m) => [m.userId!, m]));
    return {
      data: rows.map((r) => {
        const m = r.actorUserId ? byUser.get(r.actorUserId) : undefined;
        return {
          id: r.id,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          before: r.before,
          after: r.after,
          createdAt: r.createdAt.toISOString(),
          actorUserId: r.actorUserId,
          actor: r.actorUserId
            ? { name: m ? `${m.firstName} ${m.lastName}` : 'Unknown user', memberId: m?.id ?? null }
            : null,
        };
      }),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }
}
