import type { INestApplication } from '@nestjs/common';

/**
 * Everything the app needs between being created and being started. The production bootstrap and
 * the tests both call this, so they serve the same paths.
 */
export function configureApp(app: INestApplication): INestApplication {
  // The API lives under /api, which leaves every other path to the UI.
  app.setGlobalPrefix('api');
  return app;
}
