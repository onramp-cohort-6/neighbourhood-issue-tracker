import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AsyncResource } from 'node:async_hooks';
import type { HttpMetrics } from '../../infra/metrics/http-metrics.js';

/** Called every few seconds by monitors: counted, but not worth a log line each. */
const NOT_LOGGED = ['/v1/health', '/v1/metrics'];

/** The status recorded when the client went away before the answer was sent. */
const CLIENT_CLOSED = 499;

/**
 * One log line and one measurement per request. The line has the path without the
 * query, which can hold a resident's position or a photo link's signature.
 */
export function requestObserver(metrics: Pick<HttpMetrics, 'observe'>) {
  const logger = new Logger('HTTP');
  return (request: Request, response: Response, next: NextFunction): void => {
    const started = performance.now();
    const path = request.originalUrl.split('?', 1)[0]!;
    // Bound: the event fires outside the request's log context.
    const finish = AsyncResource.bind(() => {
      const ms = performance.now() - started;
      const status = response.writableFinished ? response.statusCode : CLIENT_CLOSED;
      const pattern = (request.route as { path?: unknown } | undefined)?.path;
      // An unknown address reaches Nest's catch-all, whose pattern is not a path.
      const route = typeof pattern === 'string' && pattern.startsWith('/') ? pattern : 'unmatched';
      metrics.observe(request.method, route, status, ms / 1000);
      if (NOT_LOGGED.some((prefix) => path.startsWith(prefix))) return;
      const code = response.locals.errorCode as string | undefined;
      logger.log(
        `${request.method} ${path} -> ${status}${code ? ` ${code}` : ''} in ${Math.round(ms)} ms`,
      );
    });
    response.once('close', finish);
    next();
  };
}
