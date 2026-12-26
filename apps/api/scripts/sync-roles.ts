/** Production-safe: syncs the permission catalogue and system roles. Creates no other data. */
import '../src/env';
import { PrismaClient } from '@prisma/client';
import { syncPermissionsAndRoles } from '../src/tenancy/provision';

const prisma = new PrismaClient();
syncPermissionsAndRoles(prisma)
  .then(() => console.log('Permissions and system roles synced.'))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
