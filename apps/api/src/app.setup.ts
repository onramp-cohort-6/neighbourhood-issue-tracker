import type { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import type { Env } from './config/env.js';

export const API_PREFIX = 'v1';

/**
 * Everything that shapes HTTP behaviour, in one place, so the real server and the
 * end-to-end tests run the exact same pipeline.
 */
export function configureApp(app: INestApplication, env: Env): void {
  app.setGlobalPrefix(API_PREFIX);
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'RateLimit-Remaining', 'Retry-After', 'Location'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
}
