import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomUUID } from 'crypto';
import * as argon2 from 'argon2';
import type { Prisma } from '@prisma/client';
import {
  CreateInvitationInput,
  looksLikeEmail,
  MeResponse,
  normalizePhone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AppError, badRequest, conflict, notFound } from '../common/errors';
import { config } from '../common/config';
import { randomToken, sha256 } from '../common/util';
import {
  Actor,
  canIssueLoginLink,
  effectivePermissions,
  LOGIN_BLOCKED_STATUSES,
} from '../policy/policy';
import type { TokenClaims } from '../policy/actor.loader';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/** Reusing a refresh token within this window is treated as a benign multi-tab race. */
const REFRESH_RACE_GRACE_MS = 30_000;
export const INVITATION_TTL_MS = 72 * 3600 * 1000;
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_FAILURE_RETENTION_MS = 24 * 3600_000;

// A fixed hash so failed lookups still pay the cost of a verify (no user-enumeration by timing).
let dummyHash: Promise<string> | undefined;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  static hashPassword(password: string) {
    return argon2.hash(password, { type: argon2.argon2id });
  }

  /** HMAC, not a plain hash: phone numbers are few enough to brute-force a bare SHA-256. */
  private identifierKey(normalised: string) {
    return createHmac('sha256', `login-limit:${config.jwtSecret}`).update(normalised).digest('hex');
  }

  async login(
    identifier: string,
    password: string,
    userAgent?: string,
    ip?: string,
  ): Promise<IssuedTokens> {
    const email = looksLikeEmail(identifier) ? identifier.trim().toLowerCase() : null;
    const phone = email ? null : normalizePhone(identifier);
    const where = email ? { email } : { phone: phone ?? '__invalid__' };
    const key = this.identifierKey(email ?? phone ?? identifier.trim().toLowerCase());

    // Per-identifier limit, on top of the per-IP throttle: stops slow guessing from many IPs.
    // Checked before the password, so a right guess after the limit is still refused.
    const recent = await this.prisma.loginFailure.count({
      where: { identifierHash: key, createdAt: { gt: new Date(Date.now() - LOGIN_WINDOW_MS) } },
    });
    if (recent >= config.loginIdentifierLimit)
      throw new AppError(
        429,
        'RATE_LIMITED',
        'Too many failed attempts for this phone or email. Wait 15 minutes and try again.',
      );

    const user = await this.prisma.user.findFirst({ where });
    dummyHash ??= AuthService.hashPassword('dummy-password-for-timing');
    const hash = user?.passwordHash ?? (await dummyHash);
    const ok = await argon2.verify(hash, password).catch(() => false);
    if (!user || !user.passwordHash || !ok || user.status !== 'active') {
      // Counted whether or not the account exists, so the limit reveals nothing either.
      await this.prisma.$transaction([
        this.prisma.loginFailure.create({ data: { identifierHash: key, ip: ip ?? null } }),
        this.prisma.loginFailure.deleteMany({
          where: { createdAt: { lt: new Date(Date.now() - LOGIN_FAILURE_RETENTION_MS) } },
        }),
      ]);
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Phone/email or password is incorrect');
    }
    await this.prisma.loginFailure.deleteMany({ where: { identifierHash: key } });

    const memberships = await this.prisma.member.findMany({
      where: { userId: user.id, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, tenantId: true, status: true },
    });
    const member = memberships.find((m) => !this.isBlocked(m.status));
    // Said only after the right password, so it reveals nothing to a stranger.
    if (memberships.length && !member && !user.isPlatformAdmin)
      throw new AppError(
        403,
        'MEMBERSHIP_INACTIVE',
        'Your membership is no longer active. Please contact your chapter.',
      );
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return this.issue(
      this.prisma,
      user.id,
      member?.tenantId ?? null,
      member?.id ?? null,
      randomUUID(),
      userAgent,
    );
  }

  async refresh(refreshToken: string | undefined, userAgent?: string): Promise<IssuedTokens> {
    if (!refreshToken) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
    });
    if (!session) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');

    if (session.revokedAt) {
      const sinceRevoked = Date.now() - session.revokedAt.getTime();
      if (session.replacedById && sinceRevoked < REFRESH_RACE_GRACE_MS) {
        // Another tab already rotated this token; the browser has the new cookie.
        throw new AppError(401, 'REFRESH_RACE', 'Session was refreshed elsewhere; retry');
      }
      // Reuse of a rotated token: assume theft and revoke the whole family.
      await this.prisma.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new AppError(401, 'REFRESH_REUSED', 'Session revoked, please log in again');
    }
    if (session.expiresAt < new Date()) throw new AppError(401, 'SESSION_EXPIRED', 'Please log in');

    const [user, member] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: session.userId } }),
      session.tenantId
        ? this.prisma.member.findFirst({
            where: { userId: session.userId, tenantId: session.tenantId, deletedAt: null },
          })
        : null,
    ]);
    if (
      user?.status !== 'active' ||
      (session.tenantId && (!member || this.isBlocked(member.status)))
    )
      throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');

    return this.prisma.$transaction(async (tx) => {
      // Claim the old session first: of several tabs refreshing together exactly one rotates it.
      const claimed = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new AppError(401, 'REFRESH_RACE', 'Session was refreshed elsewhere; retry');
      const { sessionId, ...tokens } = await this.issue(
        tx,
        session.userId,
        session.tenantId,
        member?.id ?? null,
        session.familyId,
        userAgent,
      );
      await tx.session.update({ where: { id: session.id }, data: { replacedById: sessionId } });
      return tokens;
    });
  }

  private isBlocked(status: string) {
    return (LOGIN_BLOCKED_STATUSES as readonly string[]).includes(status);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: sha256(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async issue(
    db: Prisma.TransactionClient,
    userId: string,
    tenantId: string | null,
    memberId: string | null,
    familyId: string,
    userAgent?: string,
  ): Promise<IssuedTokens & { sessionId: string }> {
    const refreshToken = randomToken(32);
    const refreshExpiresAt = new Date(Date.now() + config.refreshTtlDays * 86_400_000);
    const session = await db.session.create({
      data: {
        userId,
        tenantId,
        familyId,
        refreshTokenHash: sha256(refreshToken),
        expiresAt: refreshExpiresAt,
        userAgent: userAgent?.slice(0, 300),
      },
    });
    const claims: TokenClaims = { sub: userId, tid: tenantId, mid: memberId, sid: session.id };
    const accessToken = await this.jwt.signAsync(claims, { expiresIn: config.accessTtlSeconds });
    return { accessToken, refreshToken, refreshExpiresAt, sessionId: session.id };
  }

  async me(actor: Actor): Promise<MeResponse> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    const tenant = actor.tenantId
      ? await this.prisma.tenant.findUnique({ where: { id: actor.tenantId } })
      : null;
    const db = actor.tenantId ? this.prisma.forTenant(actor.tenantId) : null;
    const member =
      db && actor.memberId ? await db.member.findUnique({ where: { id: actor.memberId } }) : null;
    const unitIds = [...new Set(actor.grants.map((g) => g.unitId))];
    const units = db ? await db.orgUnit.findMany({ where: { id: { in: unitIds } } }) : [];
    const seen = new Set<string>();
    const assignments = actor.grants
      .filter((g) => !seen.has(g.unitId + g.roleKey) && seen.add(g.unitId + g.roleKey))
      .map((g) => ({
        unitId: g.unitId,
        unitName: units.find((u) => u.id === g.unitId)?.name ?? '',
        roleKey: g.roleKey,
        roleName: g.roleKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      }));
    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        isPlatformAdmin: user.isPlatformAdmin,
      },
      tenant: tenant && {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        timezone: tenant.timezone,
        currency: tenant.currency,
      },
      member: member && {
        id: member.id,
        memberNumber: member.memberNumber,
        firstName: member.firstName,
        lastName: member.lastName,
      },
      permissions: effectivePermissions(actor),
      assignments,
    };
  }

  // ---------------- invitations & resets ----------------

  async createInvitation(actor: Actor, input: CreateInvitationInput) {
    const db = this.prisma.forTenant(actor.tenantId!);
    const member = await db.member.findFirst({
      where: { id: input.memberId, deletedAt: null },
      include: {
        user: { select: { isPlatformAdmin: true } },
        assignments: { include: { unit: true, role: { include: { permissions: true } } } },
      },
    });
    if (!member) throw notFound('Member');
    if (this.isBlocked(member.status))
      throw conflict(
        'MEMBERSHIP_INACTIVE',
        'This member has left the chapter; reinstate them first',
      );
    if (input.purpose === 'invite' && member.userId) {
      throw conflict(
        'ALREADY_HAS_LOGIN',
        'This member already has a login; issue a password reset instead',
      );
    }
    if (input.purpose === 'reset' && !member.userId) {
      throw conflict('NO_LOGIN', 'This member has no login yet; send an invitation instead');
    }
    if (input.purpose === 'invite' && !member.phone && !member.email) {
      throw badRequest('NO_IDENTIFIER', 'Add a phone number or email to the member first');
    }
    // Roles that start later count too: the link stays valid for days.
    const yesterday = new Date(Date.now() - 86_400_000);
    const allowed = canIssueLoginLink(actor, {
      isPlatformAdmin: member.user?.isPlatformAdmin ?? false,
      grants: member.assignments
        .filter((a) => !a.endDate || a.endDate > yesterday)
        .flatMap((a) =>
          a.role.permissions.map((p) => ({ permission: p.permissionKey, unitPath: a.unit.path })),
        ),
    });
    if (!allowed)
      throw new AppError(
        403,
        'LINK_ABOVE_OWN_RIGHTS',
        'This person has access you do not have. Ask the President to create their link.',
      );
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const invitation = await db.$transaction(async (tx) => {
      // Only the newest link works, so one sent to the wrong chat can be cancelled by a new one.
      await tx.invitation.updateMany({
        where: { memberId: member.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { expiresAt: new Date() },
      });
      const inv = await tx.invitation.create({
        data: {
          tenantId: actor.tenantId!,
          memberId: member.id,
          purpose: input.purpose,
          tokenHash: sha256(token),
          expiresAt,
          createdBy: actor.userId,
        },
      });
      await this.audit.record(tx, actor, {
        action: `invitation.${input.purpose}`,
        entityType: 'member',
        entityId: member.id,
      });
      return inv;
    });
    return {
      id: invitation.id,
      purpose: input.purpose,
      link: `${config.webOrigin}/accept-invite/${token}`,
      expiresAt: expiresAt.toISOString(),
    };
  }

  private async findValidInvitation(token: string) {
    const inv = await this.prisma.invitation.findUnique({
      where: { tokenHash: sha256(token) },
      include: { member: { include: { user: true } } },
    });
    if (
      !inv ||
      inv.usedAt ||
      inv.expiresAt <= new Date() ||
      inv.member.deletedAt ||
      this.isBlocked(inv.member.status) ||
      (inv.purpose === 'reset' && inv.member.user?.status !== 'active')
    ) {
      throw new AppError(410, 'INVITATION_INVALID', 'This link is invalid or has expired');
    }
    return inv;
  }

  /** What the person will type to log in: the account's own details once there is an account. */
  private loginIdentifier(member: {
    phone: string | null;
    email: string | null;
    user: { phone: string | null; email: string | null } | null;
  }) {
    const source = member.user ?? member;
    return source.phone ?? source.email;
  }

  async describeInvitation(token: string) {
    const inv = await this.findValidInvitation(token);
    return {
      purpose: inv.purpose,
      firstName: inv.member.firstName,
      loginIdentifier: this.loginIdentifier(inv.member),
      expiresAt: inv.expiresAt.toISOString(),
    };
  }

  async acceptInvitation(token: string, password: string) {
    const inv = await this.findValidInvitation(token);
    const passwordHash = await AuthService.hashPassword(password);
    await this.prisma.$transaction(async (tx) => {
      // Mark used first (conditional) so a link can only be redeemed once even under races.
      const claimed = await tx.invitation.updateMany({
        where: { id: inv.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0)
        throw new AppError(410, 'INVITATION_INVALID', 'This link was already used');

      if (inv.purpose === 'reset') {
        await tx.user.update({ where: { id: inv.member.userId! }, data: { passwordHash } });
        await tx.session.updateMany({
          where: { userId: inv.member.userId!, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        // Forgetting the password is why people hit the failed-login limit: lift it.
        const { phone, email } = inv.member.user!;
        const keys = [phone, email].filter((v) => v !== null).map((v) => this.identifierKey(v));
        await tx.loginFailure.deleteMany({ where: { identifierHash: { in: keys } } });
        return;
      }
      const email = inv.member.email?.toLowerCase() ?? null;
      const phone = inv.member.phone;
      const clash = await tx.user.findFirst({
        where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
      });
      if (clash) {
        throw conflict('IDENTIFIER_IN_USE', 'This phone or email is already used by another login');
      }
      const user = await tx.user.create({ data: { email, phone, passwordHash } });
      await tx.member.update({ where: { id: inv.memberId }, data: { userId: user.id } });
    });
    return { ok: true, loginIdentifier: this.loginIdentifier(inv.member) };
  }
}
