import {
  AI_ENDPOINTS,
  analysisExtrasSchema,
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

/** The optional fields of an answer, as the side that sends them must write them. */
interface ExtrasSchema {
  safeParse(
    input: unknown,
  ):
    | { success: true; data: object }
    | { success: false; error: { issues: { path: PropertyKey[]; code: string }[] } };
}

/**
 * One contract endpoint: check the request against the contract, ask the engine,
 * check the answer against the contract, send it.
 *
 * Both checks use the backend's own schemas (@nit/shared), the same ones the worker
 * applies to what it receives. An answer the worker would reject is stopped here and
 * logged, so the failure shows up on the side that caused it.
 *
 * `extras` is the strict form of the answer's optional fields. The contract's own
 * schema reads each leniently, as the worker does, and drops a malformed one in
 * silence; this second check is what says so in the log. An optional field never costs
 * the answer itself.
 */
export function contractRoute<Request, Response extends object>(
  scope: FastifyInstance,
  path: string,
  requestSchema: Schema<Request>,
  responseSchema: Schema<Response>,
  answer: (request: Request) => Promise<Response>,
  extras?: ExtrasSchema,
): void {
  scope.post(path, async (request) => {
    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_FAILED', 'The request does not match the contract', {
        fields: toValidationIssues(parsed.error, request.body),
      });
    }
    const answered = await answer(parsed.data);
    const checked = responseSchema.safeParse(answered);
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
    if (!extras) return checked.data;
    const extra = extras.safeParse(answered);
    if (!extra.success) {
      const issues = extra.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        code: issue.code,
      }));
      request.log.warn({ issues }, 'optional fields left out: they are malformed');
      return checked.data;
    }
    // The contract's own fields win if a name is ever in both.
    return { ...extra.data, ...checked.data };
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
      analysisExtrasSchema,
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
