import { Injectable } from '@nestjs/common';
import { todayInZone } from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { dateIn } from '../common/util';
import type { Actor, Grant } from './policy';

export interface TokenClaims {
  sub: string;
  tid: string | null;
  mid: string | null;
  sid: string;
}

@Injectable()
export class ActorLoader {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Build the actor from token claims and the *current* role assignments, so ending an
   * assignment takes effect on the next request (no waiting for token expiry).
   * An assignment is active when start_date <= today and (end_date is null or end_date > today).
   */
  async load(claims: TokenClaims, ip?: string): Promise<Actor | null> {
    const user = await this.prisma.user.findUnique({ where: { id: claims.sub } });
    if (!user || user.status !== 'active') return null;

    let grants: Grant[] = [];
    if (claims.tid && claims.mid) {
      const tenant = await this.prisma.tenant.findUnique({ where: { id: claims.tid } });
      if (!tenant || tenant.status !== 'active') return null;
      const today = dateIn(todayInZone(tenant.timezone))!;
      const assignments = await this.prisma.forTenant(claims.tid).unitAssignment.findMany({
        where: {
          memberId: claims.mid,
          startDate: { lte: today },
          OR: [{ endDate: null }, { endDate: { gt: today } }],
        },
        include: { unit: true, role: { include: { permissions: true } } },
      });
      grants = assignments.flatMap((a) =>
        a.role.permissions.map((p) => ({
          permission: p.permissionKey,
          unitId: a.unitId,
          unitPath: a.unit.path,
          roleKey: a.role.key,
        })),
      );
    }

    return {
      userId: user.id,
      tenantId: claims.tid,
      memberId: claims.mid,
      isPlatformAdmin: user.isPlatformAdmin,
      grants,
      ip,
    };
  }
}
