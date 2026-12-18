import type {
  AnalyzeReportRequest,
  AnalyzeReportResponse,
  MatchFieldRoleRequest,
  TranslateRequest,
  matchFieldRoleResponseSchema,
  translateResponseSchema,
} from '@nit/shared';

export type MatchFieldRoleResponse = ReturnType<typeof matchFieldRoleResponseSchema.parse>;
export type TranslateResponse = ReturnType<typeof translateResponseSchema.parse>;

/**
 * WHAT ANSWERS THE CONTRACT
 *
 * One method per contract endpoint, in the contract's own types. The routes know
 * only this interface, so the stub and the model-backed engine are interchangeable
 * and a test can put anything behind it.
 *
 * An engine may throw; the route turns that into a failure the worker falls back
 * from. Whatever it returns is checked against the contract before it is sent.
 */
export interface CivicEngine {
  analyzeReport(request: AnalyzeReportRequest): Promise<AnalyzeReportResponse>;
  matchFieldRole(request: MatchFieldRoleRequest): Promise<MatchFieldRoleResponse>;
  translate(request: TranslateRequest): Promise<TranslateResponse>;
}
