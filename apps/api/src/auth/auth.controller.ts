import { Controller, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import {
  acceptInvitationSchema,
  AcceptInvitationInput,
  createInvitationSchema,
  CreateInvitationInput,
  loginSchema,
  LoginInput,
} from '@chapter-os/shared';
import { AuthService, IssuedTokens } from './auth.service';
import { config } from '../common/config';
import { AppError } from '../common/errors';
import { ApiZodBody, ZBody } from '../common/zod';
import { AnyAuthenticated, CurrentActor, Public, RequirePermission } from '../policy/decorators';
import { ACCESS_COOKIE } from '../policy/auth.guard';
import type { Actor } from '../policy/policy';

const REFRESH_COOKIE = 'refresh_token';
const REFRESH_PATH = '/api/v1/auth';
const SESSION_MARKER_COOKIE = 'cos_session';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  private cookieBase(): CookieOptions {
    return { httpOnly: true, secure: config.cookieSecure, sameSite: 'lax' };
  }

  private setCookies(res: Response, t: IssuedTokens) {
    res.cookie(ACCESS_COOKIE, t.accessToken, {
      ...this.cookieBase(),
      path: '/',
      maxAge: config.accessTtlSeconds * 1000,
    });
    res.cookie(REFRESH_COOKIE, t.refreshToken, {
      ...this.cookieBase(),
      path: REFRESH_PATH,
      expires: t.refreshExpiresAt,
    });
    // Non-secret marker so the web app's page middleware knows a session exists even after the
    // short-lived access cookie expires (the refresh cookie is scoped to /api/v1/auth only).
    res.cookie(SESSION_MARKER_COOKIE, '1', {
      secure: config.cookieSecure,
      sameSite: 'lax',
      path: '/',
      expires: t.refreshExpiresAt,
    });
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, { ...this.cookieBase(), path: '/' });
    res.clearCookie(REFRESH_COOKIE, { ...this.cookieBase(), path: REFRESH_PATH });
    res.clearCookie(SESSION_MARKER_COOKIE, { path: '/' });
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: config.loginRateLimit, ttl: 15 * 60_000 } })
  @ApiZodBody(loginSchema)
  async login(
    @ZBody(loginSchema) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.auth.login(
      body.identifier,
      body.password,
      req.headers['user-agent'],
      req.ip,
    );
    this.setCookies(res, tokens);
    return { ok: true };
  }

  @Post('refresh')
  @Public()
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    try {
      const tokens = await this.auth.refresh(
        req.cookies?.[REFRESH_COOKIE],
        req.headers['user-agent'],
      );
      this.setCookies(res, tokens);
      return { ok: true };
    } catch (e) {
      // A dead session must not leave a stale marker that keeps redirecting into the app.
      if (!(e instanceof AppError && e.code === 'REFRESH_RACE')) this.clearCookies(res);
      throw e;
    }
  }

  @Post('logout')
  @Public()
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    this.clearCookies(res);
    return { ok: true };
  }

  @Get('me')
  @AnyAuthenticated()
  me(@CurrentActor() actor: Actor) {
    return this.auth.me(actor);
  }

  /** Generates a single-use link (invite or password reset) to share manually, e.g. on WhatsApp. */
  @Post('invitations')
  @RequirePermission('users.invite')
  @ApiZodBody(createInvitationSchema)
  createInvitation(
    @CurrentActor() actor: Actor,
    @ZBody(createInvitationSchema) body: CreateInvitationInput,
  ) {
    return this.auth.createInvitation(actor, body);
  }

  @Get('invitations/:token')
  @Public()
  describeInvitation(@Param('token') token: string) {
    return this.auth.describeInvitation(token);
  }

  @Post('invitations/:token/accept')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: config.loginRateLimit, ttl: 15 * 60_000 } })
  @ApiZodBody(acceptInvitationSchema)
  accept(
    @Param('token') token: string,
    @ZBody(acceptInvitationSchema) body: AcceptInvitationInput,
  ) {
    return this.auth.acceptInvitation(token, body.password);
  }
}
