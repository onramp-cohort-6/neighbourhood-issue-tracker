import { randomBytes } from 'node:crypto';
import Fastify, { LogController, type FastifyInstance, type FastifyPluginAsync } from 'fastify';
import { BusyError } from './adapters/concurrency-limit.js';
import type { Env } from './config/env.js';
import { AppError, ERROR_STATUS, errorBody, type ErrorCode } from './http/errors.js';
import { requireContractVersion, requireToken } from './http/guards.js';
import { PhotoError } from './media/photo-error.js';
import { ProviderError, type ProviderErrorKind } from './ports/llm-provider.js';

export interface AppOptions {
  /** The contract endpoints. Every route in here needs the token and the contract version. */
  contractRoutes?: FastifyPluginAsync;
  /** Endpoints beyond contract v1, each behind its own switch. Same token and version checks. */
  featureRoutes?: FastifyPluginAsync;
  /** Where log lines go. Default: stdout. */
  logStream?: { write(line: string): void };
}

const PROVIDER_ERROR_CODE: Record<ProviderErrorKind, ErrorCode> = {
  timeout: 'PROVIDER_TIMEOUT',
  unavailable: 'PROVIDER_UNAVAILABLE',
  config: 'PROVIDER_UNAVAILABLE',
  bad_output: 'BAD_MODEL_OUTPUT',
  refused: 'BAD_MODEL_OUTPUT',
  budget: 'BUDGET_REACHED',
};

/**
 * An inbound request ID is kept only when it is safe to put in a header and a log line.
 * Colons and dots are let through: the worker sends the ID of a scheduled job, such as
 * `repeat:weeklyDigest:1798551510000`.
 */
const SAFE_REQUEST_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
/** A busy or slow API has usually recovered by then; the worker's own backoff starts at 5 s. */
const PHOTO_RETRY_AFTER_SECONDS = '5';

/**
 * The HTTP app, built without listening so tests can call it directly.
 *
 *   /health            open, for container health checks; a token, when one is sent,
 *                      is checked, so a caller can find out that its own is wrong
 *   contract routes    bearer token, then contract version, then the route
 *
 * Routes hold no logic: they parse, call a use case and answer.
 */
export function buildApp(env: Env, options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      stream: options.logStream,
      // Headers are not logged today; this keeps the token out if that ever changes.
      redact: ['req.headers.authorization'],
    },
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    genReqId: (request) => {
      const inbound = request.headers['x-request-id'];
      return typeof inbound === 'string' && SAFE_REQUEST_ID.test(inbound)
        ? inbound
        : `req_${randomBytes(8).toString('hex')}`;
    },
    bodyLimit: 1_048_576,
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send(errorBody('NOT_FOUND', 'No such route', request.id)),
  );

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof AppError) {
      return reply
        .status(error.status)
        .send(errorBody(error.code, error.message, request.id, error.details));
    }
    if (error instanceof PhotoError) {
      // The reason is a code; the detail may name an internal address and stays in the log.
      const details = { reason: error.reason };
      if (error.mayPass) {
        // The download failed, not the photo: the caller may ask again in a moment.
        request.log.warn(details, 'photo not fetched');
        return reply
          .status(ERROR_STATUS.PHOTO_UNREACHABLE)
          .header('Retry-After', PHOTO_RETRY_AFTER_SECONDS)
          .send(errorBody('PHOTO_UNREACHABLE', 'No photo could be fetched', request.id, details));
      }
      request.log.warn(details, 'photo unusable');
      return reply
        .status(ERROR_STATUS.PHOTO_UNUSABLE)
        .send(errorBody('PHOTO_UNUSABLE', 'A photo could not be used', request.id, details));
    }
    if (error instanceof ProviderError) {
      // The worker only needs the status to fall back; the detail is for whoever reads the log.
      const code = PROVIDER_ERROR_CODE[error.kind];
      const level = error.kind === 'config' ? 'error' : 'warn';
      request.log[level]({ kind: error.kind, detail: error.message }, 'no answer from the model');
      if (error.retryAfterSeconds) reply.header('Retry-After', String(error.retryAfterSeconds));
      return reply
        .status(ERROR_STATUS[code])
        .send(errorBody(code, 'The model gave no usable answer', request.id, { kind: error.kind }));
    }
    if (error instanceof BusyError) {
      request.log.warn('refused: too many requests at once');
      return reply
        .status(ERROR_STATUS.BUSY)
        .header('Retry-After', '1')
        .send(errorBody('BUSY', 'Too many requests at once', request.id));
    }
    const status = (error as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      // Fastify's own refusals: a body that is not JSON, too large, or of the wrong type.
      const message = error instanceof Error ? error.message : 'Bad request';
      return reply.status(status).send(errorBody('VALIDATION_FAILED', message, request.id));
    }
    // The cause goes to the log with the request ID; the caller gets nothing internal.
    request.log.error({ err: error }, 'unexpected error');
    return reply.status(500).send(errorBody('INTERNAL', 'Unexpected error', request.id));
  });

  const checkToken = requireToken(env.CIVIC_AI_TOKEN);

  app.get('/health', async (request) => {
    // No header: a container's health check. With one, the caller is asking about its
    // own setup, and a wrong token here would be refused on every real call.
    if (request.headers.authorization !== undefined) await checkToken(request);
    return { status: 'ok' };
  });

  app.register(async (scope) => {
    scope.addHook('onRequest', checkToken);
    scope.addHook('onRequest', requireContractVersion);
    if (options.contractRoutes) await scope.register(options.contractRoutes);
    if (options.featureRoutes) await scope.register(options.featureRoutes);
  });

  return app;
}
