import {
  AI_ENDPOINTS,
  analyzeReportRequestSchema,
  analyzeReportResponseSchema,
  matchFieldRoleRequestSchema,
  matchFieldRoleResponseSchema,
  toValidationIssues,
  translateRequestSchema,
  translateResponseSchema,
} from '@nit/shared';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { AppError } from '../http/errors.js';
import type { CivicEngine } from '../ports/civic-engine.js';

type ContractError = Parameters<typeof toValidationIssues>[0];

/** The part of a contract schema a route uses. */
interface Schema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: ContractError };
}

/**
 * One contract endpoint: check the request against the contract, ask the engine,
 * check the answer against the contract, send it.
 *
 * Both checks use the backend's own schemas (@nit/shared), the same ones the worker
 * applies to what it receives. An answer the worker would reject is stopped here and
 * logged, so the failure shows up on the side that caused it.
 */
function contractRoute<Request, Response>(
  scope: FastifyInstance,
  path: string,
  requestSchema: Schema<Request>,
  responseSchema: Schema<Response>,
  answer: (request: Request) => Promise<Response>,
): void {
  scope.post(path, async (request) => {
    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_FAILED', 'The request does not match the contract', {
        fields: toValidationIssues(parsed.error, request.body),
      });
    }
    const checked = responseSchema.safeParse(await answer(parsed.data));
    if (!checked.success) {
      // Where and why, never the content: it may be a resident's text.
      const issues = checked.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
      }));
      request.log.error({ issues }, 'the answer does not match the contract');
      throw new AppError('BAD_MODEL_OUTPUT', 'The answer did not match the contract');
    }
    // The parsed value: trimmed, and without any field the contract does not know.
    return checked.data;
  });
}

/** The three endpoints of contract v1, answered by the given engine. */
export function contractRoutes(engine: CivicEngine): FastifyPluginAsync {
  return async (scope) => {
    contractRoute(
      scope,
      AI_ENDPOINTS.analyzeReport,
      analyzeReportRequestSchema,
      analyzeReportResponseSchema,
      (request) => engine.analyzeReport(request),
    );
    contractRoute(
      scope,
      AI_ENDPOINTS.matchFieldRole,
      matchFieldRoleRequestSchema,
      matchFieldRoleResponseSchema,
      (request) => engine.matchFieldRole(request),
    );
    contractRoute(
      scope,
      AI_ENDPOINTS.translate,
      translateRequestSchema,
      translateResponseSchema,
      (request) => engine.translate(request),
    );
  };
}
