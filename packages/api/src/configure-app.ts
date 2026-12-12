import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { MAX_IMAGE_BYTES } from '@work-diary/shared';

/**
 * Everything the app needs between being created and being started. The production bootstrap and
 * the tests both call this, so they serve the same paths.
 */
export function configureApp(app: INestApplication): INestApplication {
  // The API lives under /api, which leaves every other path to the UI.
  app.setGlobalPrefix('api');
  // A diagram is not to be stored. Set ahead of the body parser, so that its refusals say so too.
  app.use('/api/plantuml', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // A body or an AI draft can be far longer than the parser's default of 100 kB.
  (app as NestExpressApplication).useBodyParser('json', { limit: '2mb' });
  // An image is sent as it is.
  (app as NestExpressApplication).useBodyParser('raw', { type: 'application/octet-stream', limit: MAX_IMAGE_BYTES });
  return app;
}
