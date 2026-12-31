/**
 * ERRORS
 *
 * The same error format as the backend (backend/docs/architecture.md), so one reader
 * understands the logs of both. The worker only looks at the status; the body is for
 * whoever debugs a failed call.
 */
export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  UNSUPPORTED_CONTRACT_VERSION: 400,
  UNAUTHENTICATED: 401,
  NOT_FOUND: 404,
  /** No photo of the report is a picture we accept, and asking again would not change that. */
  PHOTO_UNUSABLE: 422,
  /**
   * No photo could be fetched, for a reason that may pass (the API was slow or busy):
   * the same request may work in a moment.
   */
  PHOTO_UNREACHABLE: 503,
  INTERNAL: 500,
  /** The engine's answer is outside the contract. The worker would reject it too. */
  BAD_MODEL_OUTPUT: 502,
  /** Today's spending limit on models is reached. */
  BUDGET_REACHED: 429,
  PROVIDER_UNAVAILABLE: 503,
  /** More requests at once than the service takes, and no turn came in time to answer. */
  BUSY: 503,
  PROVIDER_TIMEOUT: 504,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** A failure the caller is told about. Anything else becomes a generic INTERNAL. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  requestId: string,
  details: Record<string, unknown> = {},
) {
  return { error: { code, message, details, requestId } };
}
