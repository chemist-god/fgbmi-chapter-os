/**
 * Extra demo data the browser tests rely on, added after `prisma/seed.ts` in the e2e database
 * only (apps/web/e2e/start-api.mjs): a meeting today for door check-in, and a breakfast with
 * unpaid tickets for recording ticket payments.
 */
import { PrismaClient } from '@prisma/client';
import { todayInZone } from '@chapter-os/shared';

const prisma = new PrismaClient();

async function main() {
  if (!/\/chapter_os_e2e_\d+/.test(process.env.DATABASE_URL ?? ''))
    throw new Error('e2e database only');
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { slug: 'young-executives-accra' },
  });
  const tenantId = tenant.id;
  const today = todayInZone(tenant.timezone);
  const d = (s: string) => new Date(`${s}T00:00:00Z`);

  if (!(await prisma.meeting.findFirst({ where: { tenantId, meetingDate: d(today) } })))
    await prisma.meeting.create({
      data: { tenantId, type: 'other', meetingDate: d(today), theme: 'E2E door check-in' },
    });

  const breakfast = await prisma.meeting.findFirstOrThrow({
    where: { tenantId, type: 'breakfast', meetingDate: { gt: d(today) } },
    orderBy: { meetingDate: 'asc' },
  });
  const event = await prisma.breakfastEvent.create({
    data: { tenantId, meetingId: breakfast.id },
  });
  const type = await prisma.ticketType.create({
    data: { tenantId, breakfastEventId: event.id, name: 'Standard', priceMinor: 15000 },
  });
  const members = await prisma.member.findMany({
    where: { tenantId, status: 'active', deletedAt: null },
    orderBy: { memberNumber: 'asc' },
    take: 12,
  });
  await prisma.breakfastTicket.createMany({
    data: members.map((m) => ({
      tenantId,
      breakfastEventId: event.id,
      ticketTypeId: type.id,
      memberId: m.id,
      amountDueMinor: 15000,
    })),
  });
  console.log(
    `✓ e2e fixtures: meeting today, breakfast ${breakfast.id} with ${members.length} tickets`,
  );
}

main().finally(() => prisma.$disconnect());
