import { Injectable } from '@nestjs/common';
import { todayInZone } from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { dateIn } from '../common/util';
import { type Actor, type Grant, LOGIN_BLOCKED_STATUSES } from './policy';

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
   * assignment takes effect on the next request (no waiting for token expiry). The same goes for
   * the session and the membership: logging out, a password reset or archiving the member ends
   * access at once (DL-079).
   * An assignment is active when start_date <= today and (end_date is null or end_date > today).
   */
  async load(claims: TokenClaims, ip?: string): Promise<Actor | null> {
    const session = await this.prisma.session.findUnique({
      where: { id: claims.sid },
      include: { user: true },
    });
    if (!session || session.userId !== claims.sub || session.expiresAt < new Date()) return null;
    const user = session.user;
    if (user.status !== 'active') return null;
    if (session.revokedAt) {
      // A rotated session's access token stays good while its family is alive (another tab
      // refreshed); after a logout or a reset the family has no live session left.
      const live =
        session.replacedById &&
        (await this.prisma.session.findFirst({
          where: { familyId: session.familyId, revokedAt: null },
          select: { id: true },
        }));
      if (!live) return null;
    }

    let grants: Grant[] = [];
    if (claims.tid && claims.mid) {
      const [tenant, member] = await Promise.all([
        this.prisma.tenant.findUnique({ where: { id: claims.tid } }),
        this.prisma.forTenant(claims.tid).member.findFirst({
          where: {
            id: claims.mid,
            userId: claims.sub,
            deletedAt: null,
            status: { notIn: [...LOGIN_BLOCKED_STATUSES] },
          },
          select: {
            assignments: { include: { unit: true, role: { include: { permissions: true } } } },
          },
        }),
      ]);
      if (!tenant || tenant.status !== 'active' || !member) return null;
      const today = dateIn(todayInZone(tenant.timezone))!;
      const active = member.assignments.filter(
        (a) => a.startDate <= today && (!a.endDate || a.endDate > today),
      );
      grants = active.flatMap((a) =>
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
