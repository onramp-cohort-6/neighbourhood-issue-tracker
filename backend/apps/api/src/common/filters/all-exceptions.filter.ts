import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { ErrorBody } from '@nit/shared';
import type { Response } from 'express';
import { normalizeError } from '../errors/normalize-error.js';
import type { RequestWithId } from '../middleware/request-id.middleware.js';

/** Query values that grant access (a signed photo link's `sig`) never reach the logs. */
const SECRET_QUERY_PARAMS = ['sig'];

export function redactUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return url;
  const query = new URLSearchParams(url.slice(queryStart + 1));
  for (const name of SECRET_QUERY_PARAMS) if (query.has(name)) query.set(name, 'REDACTED');
  return `${url.slice(0, queryStart)}?${query.toString()}`;
}

/**
 * A failed query's message lists its parameter values (emails, password and token
 * hashes, device keys): they are cut before logging. The SQL itself stays.
 */
export function redactQueryParams(text: string): string {
  return text.replace(/params: [^\n]*/g, 'params: [REDACTED]');
}

/** Stack plus the chain of causes: a failed query wraps the real database error in `cause`. */
function describeError(error: unknown): string {
  const parts: string[] = [];
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    if (!(current instanceof Error)) {
      parts.push(String(current));
      break;
    }
    parts.push(depth === 0 ? (current.stack ?? current.message) : `Caused by: ${current.message}`);
    current = current.cause;
  }
  return redactQueryParams(parts.join('\n'));
}

/** Turns every thrown error into the one error format, tagged with the request ID. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();
    const { status, code, message, details } = normalizeError(exception);

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${redactUrl(request.originalUrl)} -> ${status}`,
        describeError(exception),
      );
    }

    // For the request's own log line (see requestObserver).
    response.locals.errorCode = code;
    if (typeof details?.retryAfterSeconds === 'number') {
      response.setHeader('Retry-After', String(details.retryAfterSeconds));
    }

    const body: ErrorBody = {
      error: { code, message, ...(details ? { details } : {}), requestId: request.requestId },
    };
    response.status(status).json(body);
  }
}
