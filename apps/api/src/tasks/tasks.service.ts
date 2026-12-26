import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import {
  Paginated,
  TASK_ASSIGNEE_TRANSITIONS,
  TASK_CLOSED,
  TASK_STATUSES,
  TASK_TRANSITIONS,
  TaskAssigneesInput,
  taskAssigneesSchema,
  TaskCommentInput,
  taskCommentSchema,
  TaskCreateInput,
  taskCreateSchema,
  TaskListQuery,
  TaskRow,
  TaskStatus,
  TaskStatusInput,
  taskStatusSchema,
  TaskSummaryRow,
  TaskUpdateInput,
  TaskUpdateRow,
  taskUpdateSchema,
  todayInZone,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { Tx } from '../prisma/tenant-scope';
import { AuditService } from '../audit/audit.service';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, paginate } from '../common/util';
import { can, type Actor } from '../policy/policy';

const CLOSED = [...TASK_CLOSED];
/** A member can be given a task if a role they hold in the subtree lets them work on it. */
const ASSIGNABLE_PERMISSIONS = ['tasks.update_assigned', 'tasks.manage'];

const include = { unit: true, assignees: { include: { member: true } } } as const;
type TaskWithRefs = Prisma.TaskGetPayload<{ include: typeof include }>;

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  private async today(actor: Actor) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    return todayInZone(tenant.timezone);
  }

  private canManage(actor: Actor, unitPath: string) {
    return can(actor, 'tasks.manage', { unitPath });
  }

  private isAssignee(actor: Actor, t: TaskWithRefs) {
    return !!actor.memberId && t.assignees.some((a) => a.memberId === actor.memberId);
  }

  private managedPaths(actor: Actor) {
    return [
      ...new Set(
        actor.grants.filter((g) => g.permission === 'tasks.manage').map((g) => g.unitPath),
      ),
    ];
  }

  private toRow(actor: Actor, t: TaskWithRefs, today: string): TaskRow {
    const due = dateOut(t.dueDate);
    return {
      id: t.id,
      unit: { id: t.unit.id, name: t.unit.name },
      title: t.title,
      description: t.description,
      priority: t.priority,
      dueDate: due,
      status: t.status,
      overdue: !!due && due < today && !CLOSED.includes(t.status),
      assignees: t.assignees
        .map((a) => ({
          id: a.member.id,
          firstName: a.member.firstName,
          lastName: a.member.lastName,
        }))
        .sort((a, b) => a.lastName.localeCompare(b.lastName)),
      canManage: this.canManage(actor, t.unit.path),
      createdAt: t.createdAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
    };
  }

  /** A task the actor may see: they manage its unit or are assigned to it. Others get 404. */
  private async findVisible(actor: Actor, id: string) {
    const t = await this.db(actor).task.findUnique({ where: { id }, include });
    if (!t || !(this.canManage(actor, t.unit.path) || this.isAssignee(actor, t)))
      throw notFound('Task');
    return t;
  }

  private async managedUnit(actor: Actor, unitId: string) {
    const unit = await this.db(actor).orgUnit.findUnique({ where: { id: unitId } });
    if (!unit) throw notFound('Unit');
    if (!this.canManage(actor, unit.path)) throw forbidden();
    return unit;
  }

  // ---------- reads ----------
  async list(actor: Actor, q: TaskListQuery): Promise<Paginated<TaskRow>> {
    let scope: Prisma.TaskWhereInput;
    if (q.view === 'mine') {
      if (!actor.memberId) throw forbidden('Your login is not linked to a member record');
      scope = { assignees: { some: { memberId: actor.memberId } } };
      if (q.unitId) scope.unitId = q.unitId;
    } else if (q.view === 'unit') {
      if (!q.unitId) throw badRequest('UNIT_REQUIRED', 'Choose a unit');
      scope = { unitId: (await this.managedUnit(actor, q.unitId)).id };
    } else {
      const paths = q.unitId
        ? [(await this.managedUnit(actor, q.unitId)).path]
        : this.managedPaths(actor);
      if (!paths.length) throw forbidden();
      scope = { unit: { OR: paths.map((p) => ({ path: { startsWith: p } })) } };
    }
    const today = await this.today(actor);
    const state: Prisma.TaskWhereInput =
      q.state === 'open'
        ? { status: { notIn: CLOSED } }
        : q.state === 'closed'
          ? { status: { in: CLOSED } }
          : q.state === 'overdue'
            ? { status: { notIn: CLOSED }, dueDate: { lt: dateIn(today)! } }
            : {};
    const where: Prisma.TaskWhereInput = {
      AND: [scope, state, { status: q.status, priority: q.priority }],
    };
    const db = this.db(actor);
    const [rows, total] = await Promise.all([
      db.task.findMany({
        where,
        include,
        orderBy: [
          { dueDate: { sort: 'asc', nulls: 'last' } },
          { priority: 'desc' },
          { createdAt: 'asc' },
        ],
        ...paginate(q.page, q.pageSize),
      }),
      db.task.count({ where }),
    ]);
    return {
      data: rows.map((r) => this.toRow(actor, r, today)),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  async get(actor: Actor, id: string) {
    const t = await this.findVisible(actor, id);
    return this.toRow(actor, t, await this.today(actor));
  }

  async updates(actor: Actor, id: string): Promise<TaskUpdateRow[]> {
    await this.findVisible(actor, id);
    const db = this.db(actor);
    const rows = await db.taskUpdate.findMany({
      where: { taskId: id },
      orderBy: { createdAt: 'asc' },
    });
    const authors = await db.member.findMany({
      where: { userId: { in: [...new Set(rows.map((r) => r.authorUserId))] } },
    });
    const names = new Map(authors.map((m) => [m.userId!, `${m.firstName} ${m.lastName}`]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      fromStatus: r.fromStatus,
      toStatus: r.toStatus,
      body: r.body,
      author: names.get(r.authorUserId) ?? 'Unknown user',
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Departmental summary: open work per unit in the subtree, by status, with overdue counts. */
  async summary(actor: Actor, unitId?: string): Promise<TaskSummaryRow[]> {
    const roots = unitId
      ? [(await this.managedUnit(actor, unitId)).path]
      : this.managedPaths(actor);
    if (!roots.length) throw forbidden();
    const db = this.db(actor);
    const units = await db.orgUnit.findMany({
      where: { OR: roots.map((p) => ({ path: { startsWith: p } })) },
      orderBy: { path: 'asc' },
    });
    const ids = units.map((u) => u.id);
    const today = dateIn(await this.today(actor))!;
    const [byStatus, overdue] = await Promise.all([
      db.task.groupBy({ by: ['unitId', 'status'], where: { unitId: { in: ids } }, _count: true }),
      db.task.groupBy({
        by: ['unitId'],
        where: { unitId: { in: ids }, status: { notIn: CLOSED }, dueDate: { lt: today } },
        _count: true,
      }),
    ]);
    const rootDepth = Math.min(...roots.map((p) => p.split('/').length));
    return units.map((u) => {
      const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<
        TaskStatus,
        number
      >;
      for (const g of byStatus) if (g.unitId === u.id) counts[g.status] = g._count;
      return {
        unit: { id: u.id, name: u.name, depth: u.path.split('/').length - rootDepth },
        counts,
        overdue: overdue.find((o) => o.unitId === u.id)?._count ?? 0,
      };
    });
  }

  // ---------- writes ----------
  /** Every new assignee must hold a role in the unit's subtree that can work on tasks (422). */
  private async assertAssignable(actor: Actor, unitPath: string, memberIds: string[]) {
    if (!memberIds.length) return;
    const today = dateIn(await this.today(actor))!;
    const rows = await this.db(actor).unitAssignment.findMany({
      where: {
        memberId: { in: memberIds },
        unit: { path: { startsWith: unitPath } },
        startDate: { lte: today },
        OR: [{ endDate: null }, { endDate: { gt: today } }],
        role: { permissions: { some: { permissionKey: { in: ASSIGNABLE_PERMISSIONS } } } },
        member: { deletedAt: null, erasedAt: null },
      },
      select: { memberId: true },
    });
    const ok = new Set(rows.map((r) => r.memberId));
    const outside = memberIds.filter((id) => !ok.has(id));
    if (outside.length)
      throw new AppError(
        422,
        'ASSIGNEE_OUTSIDE_UNIT',
        'Tasks can only be assigned to people with a role in this unit or its sub-teams',
        { memberIds: outside },
      );
  }

  private async assertNotPast(actor: Actor, dueDate: string | null | undefined) {
    if (dueDate && dueDate < (await this.today(actor)))
      throw badRequest('DUE_DATE_PAST', 'The due date cannot be in the past');
  }

  private emitAssigned(actor: Actor, taskId: string, memberIds: string[]) {
    for (const memberId of memberIds)
      this.events.emit(EVENTS.taskAssigned, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        entityId: taskId,
        assigneeMemberId: memberId,
      });
  }

  async create(actor: Actor, input: TaskCreateInput) {
    const data = taskCreateSchema.parse(input);
    const unit = await this.managedUnit(actor, data.unitId);
    const assignees = [...new Set(data.assigneeMemberIds)];
    await this.assertNotPast(actor, data.dueDate);
    await this.assertAssignable(actor, unit.path, assignees);
    const task = await this.db(actor).$transaction(async (tx) => {
      const t = await tx.task.create({
        data: {
          tenantId: actor.tenantId!,
          unitId: unit.id,
          title: data.title,
          description: data.description ?? null,
          priority: data.priority,
          dueDate: data.dueDate ? dateIn(data.dueDate)! : null,
          createdBy: actor.userId,
          assignees: {
            create: assignees.map((memberId) => ({
              memberId,
              tenantId: actor.tenantId!,
              assignedBy: actor.userId,
            })),
          },
        },
        include,
      });
      await this.audit.record(tx, actor, {
        action: 'task.create',
        entityType: 'task',
        entityId: t.id,
        after: {
          unitId: t.unitId,
          title: t.title,
          priority: t.priority,
          dueDate: data.dueDate ?? null,
          assigneeMemberIds: assignees,
        },
      });
      return t;
    });
    this.emitAssigned(actor, task.id, assignees);
    return this.toRow(actor, task, await this.today(actor));
  }

  private async managedOpenTask(actor: Actor, id: string) {
    const t = await this.findVisible(actor, id);
    if (!this.canManage(actor, t.unit.path)) throw forbidden();
    if (CLOSED.includes(t.status))
      throw conflict('TASK_CLOSED', `This task is ${t.status} and can no longer be changed`);
    return t;
  }

  async update(actor: Actor, id: string, input: TaskUpdateInput) {
    const data = taskUpdateSchema.parse(input);
    const t = await this.managedOpenTask(actor, id);
    if (data.dueDate !== undefined && data.dueDate !== dateOut(t.dueDate))
      await this.assertNotPast(actor, data.dueDate);
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const patch: Prisma.TaskUpdateInput = {};
    const set = <K extends keyof typeof data>(key: K, current: unknown, value: unknown) => {
      if (data[key] === undefined || JSON.stringify(current) === JSON.stringify(value)) return;
      before[key] = current;
      after[key] = value;
    };
    set('title', t.title, data.title);
    set('description', t.description, data.description ?? null);
    set('priority', t.priority, data.priority);
    set('dueDate', dateOut(t.dueDate), data.dueDate ?? null);
    if (!Object.keys(after).length) return this.toRow(actor, t, await this.today(actor));
    if ('title' in after) patch.title = data.title;
    if ('description' in after) patch.description = data.description ?? null;
    if ('priority' in after) patch.priority = data.priority;
    if ('dueDate' in after) patch.dueDate = data.dueDate ? dateIn(data.dueDate)! : null;
    const updated = await this.db(actor).$transaction(async (tx) => {
      const u = await tx.task.update({ where: { id }, data: patch, include });
      await this.audit.record(tx, actor, {
        action: 'task.update',
        entityType: 'task',
        entityId: id,
        before,
        after,
      });
      return u;
    });
    return this.toRow(actor, updated, await this.today(actor));
  }

  /** Replace the assignee list. Only newly added people are checked against the subtree. */
  async setAssignees(actor: Actor, id: string, input: TaskAssigneesInput) {
    const data = taskAssigneesSchema.parse(input);
    const t = await this.managedOpenTask(actor, id);
    const current = t.assignees.map((a) => a.memberId);
    const wanted = [...new Set(data.memberIds)];
    const added = wanted.filter((m) => !current.includes(m));
    const removed = current.filter((m) => !wanted.includes(m));
    if (!added.length && !removed.length) return this.toRow(actor, t, await this.today(actor));
    await this.assertAssignable(actor, t.unit.path, added);
    const updated = await this.db(actor).$transaction(async (tx) => {
      if (removed.length)
        await tx.taskAssignee.deleteMany({ where: { taskId: id, memberId: { in: removed } } });
      if (added.length)
        await tx.taskAssignee.createMany({
          data: added.map((memberId) => ({
            taskId: id,
            memberId,
            tenantId: actor.tenantId!,
            assignedBy: actor.userId,
          })),
          skipDuplicates: true,
        });
      await this.audit.record(tx, actor, {
        action: 'task.assignees',
        entityType: 'task',
        entityId: id,
        before: { assigneeMemberIds: current },
        after: { assigneeMemberIds: wanted },
      });
      return tx.task.findUniqueOrThrow({ where: { id }, include });
    });
    this.emitAssigned(actor, id, added);
    return this.toRow(actor, updated, await this.today(actor));
  }

  /**
   * Move a task along (DOMAIN_MODEL §3.8). Assignees start work and send it for review;
   * managers of the unit may make any allowed move, including completing and cancelling.
   */
  async changeStatus(actor: Actor, id: string, input: TaskStatusInput) {
    const data = taskStatusSchema.parse(input);
    const t = await this.findVisible(actor, id);
    const manager = this.canManage(actor, t.unit.path);
    const worker = this.isAssignee(actor, t) && can(actor, 'tasks.update_assigned');
    if (!manager && !worker) throw forbidden();
    const allowed = manager ? TASK_TRANSITIONS[t.status] : TASK_ASSIGNEE_TRANSITIONS[t.status];
    if (!allowed.includes(data.status))
      throw conflict(
        'INVALID_TRANSITION',
        TASK_TRANSITIONS[t.status].includes(data.status)
          ? 'Only a lead of this unit can make that change'
          : `A task that is ${t.status.replace('_', ' ')} cannot become ${data.status.replace('_', ' ')}`,
      );
    const updated = await this.db(actor).$transaction(async (tx) => {
      const res = await tx.task.updateMany({
        where: { id, status: t.status },
        data: {
          status: data.status,
          completedAt: data.status === 'completed' ? new Date() : null,
        },
      });
      if (res.count !== 1)
        throw conflict('TASK_CHANGED_CONCURRENTLY', 'The task was changed meanwhile');
      await this.addUpdate(tx, actor, id, {
        kind: 'status_change',
        fromStatus: t.status,
        toStatus: data.status,
        body: data.note ?? null,
      });
      await this.audit.record(tx, actor, {
        action: 'task.status',
        entityType: 'task',
        entityId: id,
        before: { status: t.status },
        after: { status: data.status },
      });
      return tx.task.findUniqueOrThrow({ where: { id }, include });
    });
    if (data.status === 'completed')
      this.events.emit(EVENTS.taskCompleted, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        entityId: id,
      });
    return this.toRow(actor, updated, await this.today(actor));
  }

  async comment(actor: Actor, id: string, input: TaskCommentInput) {
    const data = taskCommentSchema.parse(input);
    const t = await this.findVisible(actor, id);
    if (
      !this.canManage(actor, t.unit.path) &&
      !(this.isAssignee(actor, t) && can(actor, 'tasks.update_assigned'))
    )
      throw forbidden();
    await this.db(actor).$transaction((tx) =>
      this.addUpdate(tx, actor, id, {
        kind: 'comment',
        fromStatus: null,
        toStatus: null,
        body: data.body,
      }),
    );
    return this.updates(actor, id);
  }

  private addUpdate(
    tx: Tx,
    actor: Actor,
    taskId: string,
    u: {
      kind: 'comment' | 'status_change';
      fromStatus: TaskStatus | null;
      toStatus: TaskStatus | null;
      body: string | null;
    },
  ) {
    return tx.taskUpdate.create({
      data: { ...u, tenantId: actor.tenantId!, taskId, authorUserId: actor.userId },
    });
  }
}
