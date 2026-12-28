/**
 * Central authorization policy. Pure functions (no DB, no DI) so the full permission matrix is
 * unit-testable. Controllers declare a permission with @RequirePermission; services call
 * `assertCan` for record-level checks (unit subtree, self).
 */
import {
  PermissionKey,
  SelfPermission,
  SELF_PERMISSIONS,
  UNIT_SCOPED_PERMISSIONS,
} from '@chapter-os/shared';
import { forbidden } from '../common/errors';

export interface Grant {
  permission: string;
  unitId: string;
  /** Materialised path of the unit where the role is held, e.g. "/root/membership/". */
  unitPath: string;
  roleKey: string;
}

export interface Actor {
  userId: string;
  tenantId: string | null;
  memberId: string | null;
  isPlatformAdmin: boolean;
  grants: Grant[];
  ip?: string;
}

export interface ResourceContext {
  /** For unit-scoped permissions: the path of the unit the resource belongs to. */
  unitPath?: string;
  /** For self permissions: the member the resource belongs to. */
  memberId?: string;
}

export type Action = PermissionKey | SelfPermission;

const SELF = new Set<string>(SELF_PERMISSIONS);

export function can(actor: Actor, action: Action, resource: ResourceContext = {}): boolean {
  if (!actor.tenantId) return false;

  if (SELF.has(action)) {
    if (!actor.memberId) return false;
    return resource.memberId === undefined || resource.memberId === actor.memberId;
  }

  const grants = actor.grants.filter((g) => g.permission === action);
  if (grants.length === 0) return false;

  if (UNIT_SCOPED_PERMISSIONS.has(action as PermissionKey)) {
    // Unit-scoped: must be inside the subtree of a unit where the permission is held.
    // Without a target unit (e.g. showing a "Manage" menu) holding it anywhere is enough.
    if (resource.unitPath === undefined) return true;
    return grants.some((g) => resource.unitPath!.startsWith(g.unitPath));
  }

  // Chapter-scoped: holding it on any unit grants it chapter-wide.
  return true;
}

export function assertCan(actor: Actor, action: Action, resource?: ResourceContext): void {
  if (!can(actor, action, resource)) throw forbidden();
}

/** Either the permission, or the self permission when the record is the actor's own. */
export function canReadMember(actor: Actor, memberId: string, pii = false): boolean {
  if (actor.memberId === memberId) return true;
  return can(actor, pii ? 'members.read_pii' : 'members.read');
}

/**
 * Role assignment rule: the actor must manage the target unit, and either hold
 * roles.assign_any (Presidency) or already hold every permission the role would grant there.
 * This prevents privilege escalation by unit leads.
 */
export function canAssignRole(actor: Actor, rolePermissions: string[], unitPath: string): boolean {
  if (!can(actor, 'units.manage', { unitPath })) return false;
  if (can(actor, 'roles.assign_any')) return true;
  return rolePermissions.every((p) => can(actor, p as Action, { unitPath }));
}

/** Members who have left the chapter cannot log in, whatever roles they still hold (DL-079). */
export const LOGIN_BLOCKED_STATUSES = ['archived', 'transferred'] as const;

/**
 * Whoever creates an invitation or reset link can open it, so a link is as good as the account.
 * The creator must already hold everything that account can do, or be allowed to assign any role
 * (Presidency). Without this a department lead could reset the President's password (DL-080).
 */
export function canIssueLoginLink(
  actor: Actor,
  target: { isPlatformAdmin: boolean; grants: Pick<Grant, 'permission' | 'unitPath'>[] },
): boolean {
  if (target.isPlatformAdmin) return actor.isPlatformAdmin;
  if (can(actor, 'roles.assign_any')) return true;
  return target.grants.every((g) => can(actor, g.permission as Action, { unitPath: g.unitPath }));
}

/** Effective permission keys for the web menu (`GET /auth/me`). */
export function effectivePermissions(actor: Actor): Action[] {
  const keys = new Set<Action>(actor.grants.map((g) => g.permission as Action));
  if (actor.memberId) SELF_PERMISSIONS.forEach((p) => keys.add(p));
  return [...keys].sort();
}
