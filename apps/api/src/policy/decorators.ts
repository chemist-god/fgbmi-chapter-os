import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Action, Actor } from './policy';

export const PERMISSION_KEY = 'requiredPermission';
export const PUBLIC_KEY = 'isPublic';
export const AUTHENTICATED_KEY = 'anyAuthenticated';
export const PLATFORM_ADMIN_KEY = 'platformAdmin';

/** The permission this route requires. Routes without any access declaration are denied. */
export const RequirePermission = (action: Action) => SetMetadata(PERMISSION_KEY, action);
/** No login needed (login, health, accept invitation). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Any logged-in user; the handler does its own record-level checks (e.g. /me routes). */
export const AnyAuthenticated = () => SetMetadata(AUTHENTICATED_KEY, true);
/** Platform super admin only. */
export const PlatformAdminOnly = () => SetMetadata(PLATFORM_ADMIN_KEY, true);

export const CurrentActor = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest().actor,
);
