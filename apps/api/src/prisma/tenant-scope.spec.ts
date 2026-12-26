import { Prisma } from '@prisma/client';
import { TENANT_MODELS } from './tenant-scope';

/**
 * Tables whose tenant_id is optional on purpose (system rows or platform-level actions).
 * Everything else with a tenantId column must be tenant-scoped.
 */
const OPTIONAL_TENANT_MODELS = new Set(['Role', 'Session', 'AuditLog']);

describe('tenant scoping coverage', () => {
  const models = Prisma.dmmf.datamodel.models;

  it.each(models.filter((m) => m.fields.some((f) => f.name === 'tenantId')).map((m) => m.name))(
    '%s is tenant-scoped (or listed as optional on purpose)',
    (name) => {
      const scoped = TENANT_MODELS.has(name as Prisma.ModelName);
      const optional = OPTIONAL_TENANT_MODELS.has(name);
      expect(scoped || optional).toBe(true);
    },
  );

  it('lists no model that lacks a tenantId column', () => {
    for (const name of TENANT_MODELS) {
      const model = models.find((m) => m.name === name);
      expect(model?.fields.some((f) => f.name === 'tenantId')).toBe(true);
    }
  });
});
