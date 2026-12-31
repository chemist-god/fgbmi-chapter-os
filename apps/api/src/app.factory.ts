import { INestApplication, Logger, LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors';
import { clientIp } from './common/client-ip';
import { config } from './common/config';
import { JsonLogger, requestContext } from './common/logging';

export const API_PREFIX = 'api/v1';

/** Shared by main.ts, the integration tests and the OpenAPI export script. */
export async function createApp(
  opts: { logger?: boolean | LoggerService } = {},
): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule, {
    logger:
      opts.logger === false
        ? false
        : typeof opts.logger === 'object'
          ? opts.logger
          : new JsonLogger(config.logFormat),
  });
  const http = new Logger('HTTP');
  app.setGlobalPrefix(API_PREFIX);
  app.use(clientIp);
  app.use(helmet());
  app.use(cookieParser());
  app.use((req: Request & { id?: string }, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    req.id =
      typeof incoming === 'string' && /^[\w-]{1,100}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', req.id);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      // Path only: query strings can hold names, phone numbers and QR tokens.
      const actor = (req as Request & { actor?: { userId?: string; tenantId?: string | null } })
        .actor;
      http.log({
        msg: 'request',
        method: req.method,
        path: req.baseUrl + req.path,
        status: res.statusCode,
        ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
        userId: actor?.userId,
        tenantId: actor?.tenantId ?? undefined,
      });
    });
    requestContext.run({ requestId: req.id }, next);
  });
  // The web app calls the API through its own origin (Next.js rewrite), so CORS is only
  // needed for direct calls during development.
  app.enableCors({ origin: config.webOrigin, credentials: true });
  app.useGlobalFilters(new AllExceptionsFilter());
  // Trust the hosting proxies so rate limiting sees the real client IP.
  (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set(
    'trust proxy',
    config.trustProxyHops,
  );
  return app;
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const doc = new DocumentBuilder()
    .setTitle('FGBMI Chapter OS API')
    .setDescription('Phase 1 core: foundation, membership, attendance. Auth via httpOnly cookies.')
    .setVersion('0.1.0')
    .addCookieAuth('access_token')
    .build();
  return SwaggerModule.createDocument(app, doc);
}
