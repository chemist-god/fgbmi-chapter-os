import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../prisma/tenant-scope';
import type { Actor } from '../policy/policy';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

const json = (v: unknown) =>
  v === undefined || v === null
    ? Prisma.JsonNull
    : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue);

@Injectable()
export class AuditService {
  /**
   * Write an audit row inside the caller's transaction, so the change and its audit record
   * commit (or roll back) together. `tx` must come from a tenant-scoped client.
   */
  async record(tx: Tx, actor: Actor, entry: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        before: json(entry.before),
        after: json(entry.after),
        ip: actor.ip ?? null,
      },
    });
  }
}
