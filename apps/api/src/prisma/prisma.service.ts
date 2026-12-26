import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { tenantScoped } from './tenant-scope';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly scoped = new Map<string, PrismaClient>();

  constructor() {
    // Connection is lazy (first query), so the app can boot for OpenAPI export without a DB.
    // Every tenant-scoped query runs in a transaction (row-level security, DL-075), so under load
    // waiting for a pooled connection is normal: allow longer than Prisma's 2 s default.
    super({ log: ['warn', 'error'], transactionOptions: { maxWait: 10_000, timeout: 15_000 } });
  }

  /**
   * The client every domain service must use for tenant-owned data. It injects `tenant_id`
   * into every read, write and filter, so a service cannot accidentally cross tenants.
   */
  forTenant(tenantId: string): PrismaClient {
    let client = this.scoped.get(tenantId);
    if (!client) {
      client = tenantScoped(this, tenantId);
      this.scoped.set(tenantId, client);
    }
    return client;
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
