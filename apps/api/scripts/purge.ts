/** Runs the retention purge once (DL-078). The API also runs it daily. */
import { PrismaService } from '../src/prisma/prisma.service';
import { RetentionService } from '../src/retention/retention.service';

async function main() {
  const prisma = new PrismaService();
  try {
    console.log(await new RetentionService(prisma).purge());
  } finally {
    await prisma.$disconnect();
  }
}
main();
