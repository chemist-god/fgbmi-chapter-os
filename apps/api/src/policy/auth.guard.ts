import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AppError, forbidden } from '../common/errors';
import { ActorLoader, TokenClaims } from './actor.loader';
import { AUTHENTICATED_KEY, PERMISSION_KEY, PLATFORM_ADMIN_KEY, PUBLIC_KEY } from './decorators';
import { Action, can } from './policy';

export const ACCESS_COOKIE = 'access_token';

/**
 * Global guard: authenticates the request, loads the actor and enforces the route's declared
 * access rule. Default deny: a route with no declaration is refused.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly actors: ActorLoader,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request & { actor?: unknown }>();
    const token = this.extractToken(req);
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');

    let claims: TokenClaims;
    try {
      claims = await this.jwt.verifyAsync<TokenClaims>(token);
    } catch {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Session expired');
    }
    const actor = await this.actors.load(claims, req.ip);
    if (!actor) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');
    req.actor = actor;

    if (this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN_KEY, targets)) {
      if (!actor.isPlatformAdmin) throw forbidden();
      return true;
    }
    if (this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_KEY, targets)) return true;

    const permission = this.reflector.getAllAndOverride<Action>(PERMISSION_KEY, targets);
    if (!permission) throw forbidden('Route has no access rule declared');
    if (!can(actor, permission)) throw forbidden();
    return true;
  }

  private extractToken(req: Request): string | undefined {
    const cookie = req.cookies?.[ACCESS_COOKIE];
    if (cookie) return cookie;
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) return header.slice(7);
    return undefined;
  }
}
