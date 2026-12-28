import './env';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { buildOpenApi, createApp } from './app.factory';
import { assertConfig } from './common/config';

async function bootstrap() {
  assertConfig();
  const app = await createApp();
  if (process.env.NODE_ENV !== 'production') {
    SwaggerModule.setup('api/docs', app, buildOpenApi(app));
  }
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  new Logger('Bootstrap').log(
    `Listening on port ${port} (/api/v1, docs at /api/docs outside production)`,
  );
}

bootstrap().catch((e: unknown) => {
  // Before the app exists there is no logger; say plainly why it did not start.
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
