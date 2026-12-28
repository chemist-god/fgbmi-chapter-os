import { Injectable } from '@nestjs/common';
import type { Member, MembershipCard, Prisma } from '@prisma/client';
import {
  CardActionInput,
  CardExportQuery,
  CardListQuery,
  CardListRow,
  CardPrintLogInput,
  CardReplaceInput,
  CardRow,
  Paginated,
  todayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from '../files/files.service';
import { config } from '../common/config';
import { csvCell } from '../common/csv';
import { conflict, notFound } from '../common/errors';
import { dateIn, dateOut, paginate, randomToken } from '../common/util';
import { Actor, can } from '../policy/policy';
import { memberSearchWhere } from '../members/members.service';

/** Photo links in the printer export stay valid this long (DL-038). */
export const CARD_EXPORT_LINK_TTL_SECONDS = 72 * 3600;

export const toCardRow = (c: MembershipCard): CardRow => ({
  id: c.id,
  memberId: c.memberId,
  cardNumber: c.cardNumber,
  qrToken: c.qrToken,
  status: c.status,
  issuedAt: dateOut(c.issuedAt),
  createdAt: c.createdAt.toISOString(),
  replacesCardId: c.replacesCardId,
  printCount: c.printCount,
  lastPrintedAt: c.lastPrintedAt?.toISOString() ?? null,
});

const toListRow = (c: MembershipCard & { member: Member }): CardListRow => ({
  ...toCardRow(c),
  member: {
    id: c.member.id,
    memberNumber: c.member.memberNumber,
    firstName: c.member.firstName,
    lastName: c.member.lastName,
    hasPhoto: !!c.member.photoFileId,
  },
});

/** Cards worth printing: not lost or revoked, member neither erased nor deleted. */
const PRINTABLE: Prisma.MembershipCardWhereInput = {
  status: { in: ['pending', 'issued'] },
  member: { deletedAt: null, erasedAt: null },
};

/** Allowed transitions: pending -> issued; issued -> lost; pending|issued -> revoked. */
const TRANSITIONS: Record<
  CardActionInput['action'],
  { from: MembershipCard['status'][]; to: MembershipCard['status'] }
> = {
  issue: { from: ['pending'], to: 'issued' },
  mark_lost: { from: ['issued'], to: 'lost' },
  revoke: { from: ['pending', 'issued'], to: 'revoked' },
};

@Injectable()
export class CardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  async listForMember(actor: Actor, memberId: string): Promise<CardRow[]> {
    const cards = await this.db(actor).membershipCard.findMany({
      where: { memberId },
      orderBy: { createdAt: 'desc' },
    });
    return cards.map(toCardRow);
  }

  async list(actor: Actor, q: CardListQuery): Promise<Paginated<CardListRow>> {
    const where: Prisma.MembershipCardWhereInput = {
      member: { deletedAt: null, ...memberSearchWhere(q.search) },
      ...(q.status ? { status: q.status } : {}),
      ...(q.printed === 'yes' ? { printCount: { gt: 0 } } : {}),
      ...(q.printed === 'no' ? { printCount: 0 } : {}),
    };
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.membershipCard.findMany({
        where,
        include: { member: true },
        orderBy: [{ createdAt: 'desc' }, { cardNumber: 'asc' }],
        ...paginate(q.page, q.pageSize),
      }),
      db.membershipCard.count({ where }),
    ]);
    return { data: rows.map(toListRow), meta: { page: q.page, pageSize: q.pageSize, total } };
  }

  async create(actor: Actor, memberId: string): Promise<CardRow> {
    const db = this.db(actor);
    const member = await db.member.findFirst({ where: { id: memberId, deletedAt: null } });
    if (!member) throw notFound('Member');
    const active = await db.membershipCard.findFirst({
      where: { memberId, status: { in: ['pending', 'issued'] } },
    });
    if (active)
      throw conflict(
        'CARD_EXISTS',
        `Member already has a ${active.status} card (${active.cardNumber})`,
      );
    const count = await db.membershipCard.count({ where: { memberId } });
    return db.$transaction(async (tx) => {
      const card = await tx.membershipCard.create({
        data: {
          tenantId: actor.tenantId!,
          memberId,
          cardNumber: `${member.memberNumber}-${String(count + 1).padStart(2, '0')}`,
          qrToken: randomToken(16),
        },
      });
      await this.audit.record(tx, actor, {
        action: 'card.create',
        entityType: 'membership_card',
        entityId: card.id,
        after: { cardNumber: card.cardNumber, memberId },
      });
      return toCardRow(card);
    });
  }

  async act(actor: Actor, cardId: string, input: CardActionInput): Promise<CardRow> {
    const db = this.db(actor);
    const card = await db.membershipCard.findUnique({ where: { id: cardId } });
    if (!card) throw notFound('Card');
    const t = TRANSITIONS[input.action];
    if (!t.from.includes(card.status)) {
      throw conflict(
        'INVALID_TRANSITION',
        `Cannot ${input.action.replace('_', ' ')} a ${card.status} card`,
      );
    }
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    return db.$transaction(async (tx) => {
      const res = await tx.membershipCard.updateMany({
        where: { id: cardId, status: card.status },
        data: {
          status: t.to,
          ...(t.to === 'issued' ? { issuedAt: dateIn(todayInZone(tenant.timezone)) } : {}),
          // A lost or revoked card's printed QR must stop working: rotate the token.
          ...(t.to === 'lost' || t.to === 'revoked' ? { qrToken: randomToken(16) } : {}),
        },
      });
      if (res.count !== 1)
        throw conflict('CARD_CHANGED_CONCURRENTLY', 'The card was changed meanwhile; retry');
      const updated = await tx.membershipCard.findUniqueOrThrow({ where: { id: cardId } });
      await this.audit.record(tx, actor, {
        action: `card.${input.action}`,
        entityType: 'membership_card',
        entityId: cardId,
        before: { status: card.status },
        after: { status: t.to },
      });
      return toCardRow(updated);
    });
  }

  /**
   * Replace a lost or damaged card (DL-038): the old card stops working (status lost or revoked,
   * QR token rotated) and a new pending card points back at it. One transaction.
   */
  async replace(actor: Actor, cardId: string, input: CardReplaceInput): Promise<CardRow> {
    const db = this.db(actor);
    const card = await db.membershipCard.findUnique({
      where: { id: cardId },
      include: { member: true },
    });
    if (!card) throw notFound('Card');
    if (card.status !== 'pending' && card.status !== 'issued')
      throw conflict('INVALID_TRANSITION', `A ${card.status} card cannot be replaced`);
    if (card.member.deletedAt || card.member.erasedAt)
      throw conflict('MEMBER_UNAVAILABLE', 'This member was archived or erased');
    // A card that never left the office can't be lost by the member: it is revoked.
    const oldStatus = input.reason === 'lost' && card.status === 'issued' ? 'lost' : 'revoked';
    return db.$transaction(async (tx) => {
      const res = await tx.membershipCard.updateMany({
        where: { id: cardId, status: card.status },
        data: { status: oldStatus, qrToken: randomToken(16) },
      });
      if (res.count !== 1)
        throw conflict('CARD_CHANGED_CONCURRENTLY', 'The card was changed meanwhile; retry');
      const count = await tx.membershipCard.count({ where: { memberId: card.memberId } });
      const created = await tx.membershipCard.create({
        data: {
          tenantId: actor.tenantId!,
          memberId: card.memberId,
          cardNumber: `${card.member.memberNumber}-${String(count + 1).padStart(2, '0')}`,
          qrToken: randomToken(16),
          replacesCardId: cardId,
        },
      });
      await this.audit.record(tx, actor, {
        action: 'card.replace',
        entityType: 'membership_card',
        entityId: cardId,
        before: { status: card.status },
        after: { status: oldStatus, reason: input.reason, replacementId: created.id },
      });
      await this.audit.record(tx, actor, {
        action: 'card.create',
        entityType: 'membership_card',
        entityId: created.id,
        after: { cardNumber: created.cardNumber, memberId: card.memberId, replaces: cardId },
      });
      return toCardRow(created);
    });
  }

  /** Record a print run: every card must be printable; each gets its count bumped. */
  async logPrint(actor: Actor, input: CardPrintLogInput) {
    const ids = [...new Set(input.cardIds)];
    const db = this.db(actor);
    const printable = await db.membershipCard.findMany({
      where: { id: { in: ids }, ...PRINTABLE },
      select: { id: true },
    });
    if (printable.length !== ids.length) {
      const ok = new Set(printable.map((c) => c.id));
      throw conflict('CARDS_NOT_PRINTABLE', 'Some cards are lost, revoked or not found', {
        cardIds: ids.filter((id) => !ok.has(id)),
      });
    }
    const printedAt = new Date();
    await db.$transaction(async (tx) => {
      await tx.membershipCard.updateMany({
        where: { id: { in: ids } },
        data: { printCount: { increment: 1 }, lastPrintedAt: printedAt },
      });
      for (const id of ids)
        await this.audit.record(tx, actor, {
          action: 'card.print',
          entityType: 'membership_card',
          entityId: id,
          after: { printedAt: printedAt.toISOString() },
        });
    });
    return { printed: ids.length, printedAt: printedAt.toISOString() };
  }

  /** Resolve a scanned QR token to the member, only for currently issued cards. */
  async lookup(actor: Actor, qrToken: string) {
    const card = await this.db(actor).membershipCard.findFirst({
      where: { qrToken, status: 'issued' },
      include: { member: true },
    });
    if (!card || card.member.deletedAt) throw notFound('Active card');
    const m = card.member;
    return {
      cardNumber: card.cardNumber,
      member: {
        id: m.id,
        memberNumber: m.memberNumber,
        firstName: m.firstName,
        lastName: m.lastName,
      },
    };
  }

  /**
   * CSV for whoever prints the plastic cards. Photo links are signed and expire after
   * CARD_EXPORT_LINK_TTL_SECONDS; they are included only for staff who may see personal data.
   */
  async printExport(actor: Actor, q: CardExportQuery): Promise<string> {
    const cards = await this.db(actor).membershipCard.findMany({
      where: {
        ...PRINTABLE,
        ...(q.status !== 'all' ? { status: q.status } : {}),
        ...(q.printed === 'yes' ? { printCount: { gt: 0 } } : {}),
        ...(q.printed === 'no' ? { printCount: 0 } : {}),
      },
      include: { member: true, replaces: { select: { cardNumber: true } } },
      orderBy: { cardNumber: 'asc' },
    });
    const withPhotos = can(actor, 'members.read_pii');
    const lines = [
      'member_number,first_name,last_name,card_number,qr_token,status,photo_url,print_count,replaces_card_number',
    ];
    for (const c of cards) {
      const photo =
        withPhotos && c.member.photoFileId
          ? config.webOrigin +
            this.files.signedPath(c.member.photoFileId, CARD_EXPORT_LINK_TTL_SECONDS)
          : '';
      lines.push(
        [
          c.member.memberNumber,
          c.member.firstName,
          c.member.lastName,
          c.cardNumber,
          c.qrToken,
          c.status,
          photo,
          c.printCount,
          c.replaces?.cardNumber ?? '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return lines.join('\n') + '\n';
  }
}
