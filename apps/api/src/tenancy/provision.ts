import { randomUUID } from 'crypto';
import { Prisma, PrismaClient, TenantLevel } from '@prisma/client';
import {
  PERMISSIONS,
  PERMISSION_KEYS,
  ROLE_KEYS,
  SYSTEM_ROLES,
  TENANT_LEVELS,
  TenantCreateInput,
} from '@chapter-os/shared';

/**
 * Idempotently sync the permission catalogue and system roles from @chapter-os/shared into the
 * database. Run by the seed and safe to run on every deploy.
 */
export async function syncPermissionsAndRoles(prisma: PrismaClient): Promise<void> {
  for (const key of PERMISSION_KEYS) {
    await prisma.permission.upsert({
      where: { key },
      create: { key, description: PERMISSIONS[key] },
      update: { description: PERMISSIONS[key] },
    });
  }
  await prisma.permission.deleteMany({ where: { key: { notIn: PERMISSION_KEYS } } });

  for (const key of ROLE_KEYS) {
    const def = SYSTEM_ROLES[key];
    const existing = await prisma.role.findFirst({ where: { tenantId: null, key } });
    const role = existing
      ? await prisma.role.update({
          where: { id: existing.id },
          data: { name: def.name, description: def.description },
        })
      : await prisma.role.create({ data: { key, name: def.name, description: def.description } });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: def.permissions.map((permissionKey) => ({ roleId: role.id, permissionKey })),
    });
  }
}

export const DEFAULT_DEPARTMENTS = ['Presidency', 'Membership', 'Finance', 'Publicity'] as const;

/** A parent must sit strictly above its child: organization > country > region > chapter. */
export function assertValidParent(childLevel: TenantLevel, parentLevel: TenantLevel | null) {
  if (parentLevel === null) return;
  if (TENANT_LEVELS.indexOf(parentLevel) >= TENANT_LEVELS.indexOf(childLevel)) {
    throw new Error(`A ${childLevel} cannot sit under a ${parentLevel}`);
  }
}

async function createTenantRow(
  tx: Prisma.TransactionClient,
  input: TenantCreateInput,
  level: TenantLevel,
) {
  if (input.parentTenantId) {
    const parent = await tx.tenant.findUnique({ where: { id: input.parentTenantId } });
    if (!parent) throw new Error('Parent tenant not found');
    assertValidParent(level, parent.level);
  }
  return tx.tenant.create({
    data: {
      name: input.name,
      slug: input.slug,
      level,
      parentTenantId: input.parentTenantId ?? null,
      memberNumberPrefix: level === 'chapter' ? input.memberNumberPrefix : null,
      country: input.country ?? 'GH',
      timezone: input.timezone ?? 'Africa/Accra',
      currency: input.currency ?? 'GHS',
    },
  });
}

/** Create an organization, country or region: structure only, no members or units. */
export async function provisionStructureTenant(prisma: PrismaClient, input: TenantCreateInput) {
  const level = input.level ?? 'chapter';
  if (level === 'chapter') throw new Error('Use provisionTenant for chapters');
  return prisma.$transaction((tx) => createTenantRow(tx, input, level));
}

/** Create a chapter with its root unit (the chapter itself) and the confirmed departments. */
export function provisionTenant(prisma: PrismaClient, input: TenantCreateInput) {
  return prisma.$transaction((tx) => createChapter(tx, input));
}

export async function createChapter(tx: Prisma.TransactionClient, input: TenantCreateInput) {
  if ((input.level ?? 'chapter') !== 'chapter')
    throw new Error('Use provisionStructureTenant for levels above a chapter');
  const tenant = await createTenantRow(tx, input, 'chapter');
  const rootId = randomUUID();
  const root = await tx.orgUnit.create({
    data: {
      id: rootId,
      tenantId: tenant.id,
      name: input.name,
      type: 'chapter',
      path: `/${rootId}/`,
    },
  });
  const departments: Record<string, { id: string; path: string }> = {};
  for (const name of DEFAULT_DEPARTMENTS) {
    const id = randomUUID();
    const unit = await tx.orgUnit.create({
      data: {
        id,
        tenantId: tenant.id,
        parentId: root.id,
        name,
        type: 'department',
        path: `${root.path}${id}/`,
      },
    });
    departments[name] = { id: unit.id, path: unit.path };
  }
  return { tenant, root, departments };
}
