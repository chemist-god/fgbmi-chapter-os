import { AsyncLocalStorage } from 'node:async_hooks';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Models that carry a mandatory tenant_id. Every query against them through a tenant-scoped
 * client gets `tenantId` added to its filter (reads, updates, deletes) or data (creates).
 * Global tables (users, sessions, permissions, roles, tenants) are deliberately excluded.
 */
export const TENANT_MODELS: ReadonlySet<Prisma.ModelName> = new Set<Prisma.ModelName>([
  'TenantCounter',
  'ChapterSetting',
  'Invitation',
  'OrgUnit',
  'UnitAssignment',
  'AuditLog',
  'Member',
  'MembershipStatusHistory',
  'MembershipCard',
  'SubscriptionPlan',
  'MemberSubscription',
  'SubscriptionPayment',
  'Import',
  'ImportRow',
  'StoredFile',
  'Meeting',
  'AttendanceRecord',
  'BreakfastEvent',
  'TicketType',
  'BreakfastTicket',
  'TicketPayment',
  'FollowUp',
  'Task',
  'TaskAssignee',
  'TaskUpdate',
  'FinanceCategory',
  'FinanceEntry',
  'Announcement',
]);

const WHERE_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
]);

type Args = Record<string, unknown> & { where?: object; data?: unknown; create?: object };

/**
 * Set while a tenant-scoped interactive transaction runs its callback: its queries already carry
 * the tenant setting and role, so they are not wrapped again.
 */
const inTenantTx = new AsyncLocalStorage<string>();

/** The role tenant-scoped queries run as, so row-level security applies (DL-020, DL-075). */
export const RLS_ROLE = 'chapter_app';

/** Statement that confines the current transaction to one tenant. */
const confine = (db: PrismaClient | Prisma.TransactionClient, tenantId: string) =>
  db.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('role', ${RLS_ROLE}, true)`;

const RAW = new Set(['$queryRaw', '$executeRaw', '$queryRawUnsafe', '$executeRawUnsafe']);

export function tenantScoped(prisma: PrismaClient, tenantId: string): PrismaClient {
  if (!tenantId) throw new Error('tenantScoped() requires a tenantId');
  const withTenant = (data: unknown) =>
    Array.isArray(data) ? data.map((d) => ({ ...d, tenantId })) : { ...(data as object), tenantId };

  const extended = prisma.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          let a = args as Args;
          if (TENANT_MODELS.has(model as Prisma.ModelName)) {
            a = { ...a };
            if (operation === 'create') {
              a.data = withTenant(a.data);
            } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
              a.data = withTenant(a.data);
            } else if (operation === 'upsert') {
              a.where = { ...a.where, tenantId };
              a.create = withTenant(a.create) as object;
            } else if (WHERE_OPERATIONS.has(operation)) {
              a.where = { ...a.where, tenantId };
            } else {
              throw new Error(`tenant-scope: unhandled operation ${operation} on ${model}`);
            }
          }
          // Inside a scoped interactive transaction the setting is already in place.
          if (inTenantTx.getStore() === tenantId) return query(a);
          // Otherwise run the query in its own short transaction under the tenant setting and role,
          // so row-level security applies to it.
          const [, result] = await prisma.$transaction([confine(prisma, tenantId), query(a)]);
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;

  type TxFn = (tx: Prisma.TransactionClient) => Promise<unknown>;
  const transaction = (fn: TxFn | unknown[], options?: object) => {
    if (typeof fn !== 'function')
      throw new Error('tenant-scope: use an interactive transaction (a callback), not an array');
    return extended.$transaction(async (tx) => {
      await confine(tx, tenantId);
      return inTenantTx.run(tenantId, () => (fn as TxFn)(tx));
    }, options);
  };
  const raw =
    (name: string) =>
    (...args: unknown[]) => {
      const call = (db: object) =>
        (db as Record<string, (...a: unknown[]) => Promise<unknown>>)[name](...args);
      if (inTenantTx.getStore() === tenantId) return call(extended);
      return transaction((tx) => call(tx));
    };

  return new Proxy(extended, {
    get(target, prop) {
      if (prop === '$transaction') return transaction;
      if (typeof prop === 'string' && RAW.has(prop)) return raw(prop);
      return Reflect.get(target, prop);
    },
  });
}

/** A transaction client obtained from a tenant-scoped client. */
export type Tx = Prisma.TransactionClient;
