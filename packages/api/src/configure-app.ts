import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Everything the app needs between being created and being started. The production bootstrap and
 * the tests both call this, so they serve the same paths.
 */
export function configureApp(app: INestApplication): INestApplication {
  // The API lives under /api, which leaves every other path to the UI.
  app.setGlobalPrefix('api');
  // A body or an AI draft can be far longer than the parser's default of 100 kB.
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  return app;
}
