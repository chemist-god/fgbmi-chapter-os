import type { Prisma, PrismaClient } from '@prisma/client';
import {
  type MemberCreateInput,
  memberCreateSchema,
  normalizePhone,
  tenantCreateSchema,
  todayInZone,
} from '@chapter-os/shared';
import { INVITATION_TTL_MS } from '../auth/auth.service';
import { nextMemberNumber } from '../common/counters';
import { dateIn, randomToken, sha256 } from '../common/util';
import { LOGIN_BLOCKED_STATUSES } from '../policy/policy';
import { createChapter } from './provision';

/**
 * The first chapter and its President, for a new installation (DL-083). Everyone else is invited
 * from inside the app, but somebody has to be able to log in first. Used only by
 * scripts/create-chapter.ts, which needs the database address; no HTTP route reaches it.
 */
export interface FirstChapterInput {
  name: string;
  memberNumberPrefix: string;
  president: Pick<MemberCreateInput, 'firstName' | 'lastName' | 'phone' | 'email'>;
}

export const chapterSlug = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');

/** Everything or nothing: a mistake never leaves a chapter without a President. */
export async function createFirstChapter(
  prisma: PrismaClient,
  input: FirstChapterInput,
  webOrigin: string,
) {
  const chapter = tenantCreateSchema.parse({
    name: input.name,
    slug: chapterSlug(input.name),
    memberNumberPrefix: input.memberNumberPrefix,
  });
  const person = memberCreateSchema.parse(input.president);
  const phone = normalizePhone(person.phone);
  if (person.phone && !phone) throw new Error(`"${person.phone}" is not a valid phone number`);
  const email = person.email?.toLowerCase() ?? null;
  if (!phone && !email) throw new Error('The President needs a phone number or an email to log in');

  return prisma.$transaction(
    async (tx) => {
      const taken = await tx.user.findFirst({
        where: { OR: [...(phone ? [{ phone }] : []), ...(email ? [{ email }] : [])] },
      });
      if (taken) throw new Error('That phone number or email already belongs to another login');
      const role = await tx.role.findFirst({ where: { tenantId: null, key: 'president' } });
      if (!role) throw new Error('Roles are missing: run db:deploy and then db:sync-roles first');

      const { tenant, root } = await createChapter(tx, chapter);
      const today = dateIn(todayInZone(tenant.timezone))!;
      const member = await tx.member.create({
        data: {
          tenantId: tenant.id,
          memberNumber: await nextMemberNumber(tx, tenant.id, tenant.memberNumberPrefix),
          firstName: person.firstName,
          lastName: person.lastName,
          phone,
          email,
          status: 'active',
        },
      });
      await tx.membershipStatusHistory.create({
        data: {
          tenantId: tenant.id,
          memberId: member.id,
          toStatus: 'active',
          effectiveDate: today,
          reason: 'First President (setup)',
        },
      });
      await tx.unitAssignment.create({
        data: {
          tenantId: tenant.id,
          memberId: member.id,
          unitId: root.id,
          roleId: role.id,
          startDate: today,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          action: 'chapter.create',
          entityType: 'tenant',
          entityId: tenant.id,
          after: { name: tenant.name, memberNumber: member.memberNumber },
        },
      });
      return issueLink(tx, member, webOrigin);
    },
    // A hosted database can be far away: about 20 short statements.
    { timeout: 60_000, maxWait: 20_000 },
  );
}

/** The people who hold the President role now, in a chapter that was already set up. */
export async function findPresidents(prisma: PrismaClient, slug: string) {
  const tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) return null;
  const today = dateIn(todayInZone(tenant.timezone))!;
  return prisma.member.findMany({
    where: {
      tenantId: tenant.id,
      deletedAt: null,
      status: { notIn: [...LOGIN_BLOCKED_STATUSES] },
      assignments: {
        some: {
          role: { key: 'president' },
          startDate: { lte: today },
          OR: [{ endDate: null }, { endDate: { gt: today } }],
        },
      },
    },
  });
}

type LinkMember = { id: string; tenantId: string; userId: string | null };

/** A new link when the first one expired, or when the only President is locked out. */
export const renewPresidentLink = (prisma: PrismaClient, member: LinkMember, webOrigin: string) =>
  prisma.$transaction((tx) => issueLink(tx, member, webOrigin), { timeout: 60_000 });

async function issueLink(tx: Prisma.TransactionClient, member: LinkMember, webOrigin: string) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
  const purpose = member.userId ? 'reset' : 'invite';
  await tx.invitation.updateMany({
    where: { memberId: member.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { expiresAt: new Date() },
  });
  await tx.invitation.create({
    data: {
      tenantId: member.tenantId,
      memberId: member.id,
      purpose,
      tokenHash: sha256(token),
      expiresAt,
      createdBy: member.id, // nobody is logged in; the audit entry has no actor
    },
  });
  await tx.auditLog.create({
    data: {
      tenantId: member.tenantId,
      action: `invitation.${purpose}`,
      entityType: 'member',
      entityId: member.id,
    },
  });
  return { link: `${webOrigin}/accept-invite/${token}`, expiresAt, purpose };
}
