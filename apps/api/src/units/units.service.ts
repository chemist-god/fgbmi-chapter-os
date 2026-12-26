import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'crypto';
import {
  AssignmentCreateInput,
  AssignmentRow,
  todayInZone,
  UnitCreateInput,
  UnitNode,
  UnitUpdateInput,
} from '@chapter-os/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { badRequest, forbidden, notFound } from '../common/errors';
import { EVENTS } from '../common/events';
import { dateIn, dateOut, diff } from '../common/util';
import { Actor, assertCan, canAssignRole } from '../policy/policy';

@Injectable()
export class UnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  private db(actor: Actor) {
    return this.prisma.forTenant(actor.tenantId!);
  }

  async tree(actor: Actor): Promise<UnitNode[]> {
    const units = await this.db(actor).orgUnit.findMany({ orderBy: [{ path: 'asc' }] });
    const nodes = new Map<string, UnitNode>(
      units.map((u) => [
        u.id,
        {
          id: u.id,
          parentId: u.parentId,
          name: u.name,
          type: u.type,
          path: u.path,
          leadMemberId: u.leadMemberId,
          children: [],
        },
      ]),
    );
    const roots: UnitNode[] = [];
    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    return roots;
  }

  private async getUnit(actor: Actor, id: string) {
    const unit = await this.db(actor).orgUnit.findUnique({ where: { id } });
    if (!unit) throw notFound('Unit');
    return unit;
  }

  async create(actor: Actor, input: UnitCreateInput) {
    const parent = await this.getUnit(actor, input.parentId);
    assertCan(actor, 'units.manage', { unitPath: parent.path });
    const id = randomUUID();
    return this.db(actor).$transaction(async (tx) => {
      const unit = await tx.orgUnit.create({
        data: {
          id,
          tenantId: actor.tenantId!,
          parentId: parent.id,
          name: input.name,
          type: parent.type === 'chapter' ? 'department' : 'sub_unit',
          path: `${parent.path}${id}/`,
        },
      });
      await this.audit.record(tx, actor, {
        action: 'unit.create',
        entityType: 'org_unit',
        entityId: unit.id,
        after: unit,
      });
      return unit;
    });
  }

  async update(actor: Actor, id: string, input: UnitUpdateInput) {
    const unit = await this.getUnit(actor, id);
    assertCan(actor, 'units.manage', { unitPath: unit.path });
    if (input.leadMemberId) {
      const lead = await this.db(actor).member.findFirst({
        where: { id: input.leadMemberId, deletedAt: null },
      });
      if (!lead) throw badRequest('INVALID_MEMBER', 'Lead must be a member of this chapter');
    }
    return this.db(actor).$transaction(async (tx) => {
      const updated = await tx.orgUnit.update({ where: { id }, data: input });
      const d = diff(unit, input);
      if (d.changed) {
        await this.audit.record(tx, actor, {
          action: 'unit.update',
          entityType: 'org_unit',
          entityId: id,
          ...d,
        });
      }
      return updated;
    });
  }

  /** People in a unit; with `subtree`, also everyone in its sub-units (department view). */
  async assignments(actor: Actor, unitId: string, subtree = false): Promise<AssignmentRow[]> {
    const unit = await this.getUnit(actor, unitId);
    const rows = await this.db(actor).unitAssignment.findMany({
      where: subtree ? { unit: { path: { startsWith: unit.path } } } : { unitId },
      include: { member: true, role: true, unit: true },
      orderBy: [
        { unit: { path: 'asc' } },
        { endDate: { sort: 'asc', nulls: 'first' } },
        { startDate: 'desc' },
      ],
    });
    return rows.map((a) => ({
      id: a.id,
      unitId: a.unitId,
      ...(subtree ? { unitName: a.unit.name } : {}),
      member: {
        id: a.member.id,
        firstName: a.member.firstName,
        lastName: a.member.lastName,
        memberNumber: a.member.memberNumber,
      },
      role: { key: a.role.key, name: a.role.name },
      startDate: dateOut(a.startDate)!,
      endDate: dateOut(a.endDate),
    }));
  }

  async assign(actor: Actor, unitId: string, input: AssignmentCreateInput) {
    const unit = await this.getUnit(actor, unitId);
    const role = await this.prisma.role.findFirst({
      where: { key: input.roleKey, OR: [{ tenantId: null }, { tenantId: actor.tenantId }] },
      include: { permissions: true },
    });
    if (!role) throw notFound('Role');
    const rolePerms = role.permissions.map((p) => p.permissionKey);
    if (!canAssignRole(actor, rolePerms, unit.path)) {
      throw forbidden(
        'You can only assign roles within your own unit, and only with permissions you hold',
      );
    }
    const member = await this.db(actor).member.findFirst({
      where: { id: input.memberId, deletedAt: null },
    });
    if (!member) throw badRequest('INVALID_MEMBER', 'Member not found in this chapter');
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId! } });
    const startDate = dateIn(input.startDate ?? todayInZone(tenant.timezone))!;

    const created = await this.db(actor).$transaction(async (tx) => {
      const a = await tx.unitAssignment.create({
        data: {
          tenantId: actor.tenantId!,
          unitId,
          memberId: member.id,
          roleId: role.id,
          startDate,
        },
      });
      await this.audit.record(tx, actor, {
        action: 'role.assign',
        entityType: 'unit_assignment',
        entityId: a.id,
        after: {
          unitId,
          unitName: unit.name,
          memberId: member.id,
          roleKey: role.key,
          startDate: input.startDate,
        },
      });
      return a;
    });
    this.events.emit(EVENTS.roleAssigned, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      entityId: created.id,
      roleKey: role.key,
    });
    return created;
  }

  /** Access ends at the start of `endDate` (an assignment ended today stops working immediately). */
  async endAssignment(actor: Actor, id: string, endDate: string) {
    const a = await this.db(actor).unitAssignment.findUnique({
      where: { id },
      include: { unit: true },
    });
    if (!a) throw notFound('Assignment');
    assertCan(actor, 'units.manage', { unitPath: a.unit.path });
    if (dateIn(endDate)! < a.startDate)
      throw badRequest('INVALID_DATE', 'End date is before start date');
    return this.db(actor).$transaction(async (tx) => {
      const updated = await tx.unitAssignment.update({
        where: { id },
        data: { endDate: dateIn(endDate) },
      });
      await this.audit.record(tx, actor, {
        action: 'role.end',
        entityType: 'unit_assignment',
        entityId: id,
        before: { endDate: dateOut(a.endDate) },
        after: { endDate },
      });
      return updated;
    });
  }

  async roles(actor: Actor) {
    const roles = await this.prisma.role.findMany({
      where: { OR: [{ tenantId: null }, { tenantId: actor.tenantId }] },
      include: { permissions: true },
      orderBy: { name: 'asc' },
    });
    return roles.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      description: r.description,
      permissions: r.permissions.map((p) => p.permissionKey),
    }));
  }
}
