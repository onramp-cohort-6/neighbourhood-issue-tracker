import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { requestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { requestObserver } from './common/middleware/request-observer.middleware.js';
import type { Env } from './config/env.js';
import { HttpMetrics } from './infra/metrics/http-metrics.js';

export const API_PREFIX = 'v1';

/**
 * Everything that shapes HTTP behaviour, in one place, so the real server and the
 * end-to-end tests run the exact same pipeline.
 */
export function configureApp(app: INestApplication, env: Env): void {
  app.setGlobalPrefix(API_PREFIX);
  // Where `request.ip` comes from: the connection, or the header our own proxies add.
  (app as NestExpressApplication).set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(requestIdMiddleware);
  app.use(requestObserver(app.get(HttpMetrics)));
  app.use(helmet());
  // Responses carry tokens and signed photo links: nothing is cached unless a route
  // says otherwise (photos and the public map set their own Cache-Control).
  app.use(
    (
      _request: unknown,
      response: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      response.setHeader('Cache-Control', 'no-store');
      next();
    },
  );
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true,
    exposedHeaders: ['X-Request-Id', 'RateLimit-Remaining', 'Retry-After', 'Location'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
}
