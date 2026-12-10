/**
 * Every API error has the same shape, so the frontend handles errors in one place:
 *
 *   { "error": { "code": "RATE_LIMITED", "message": "...", "details": {...}, "requestId": "req_..." } }
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  /** Any other client error with no more specific code. */
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  CHALLENGE_REQUIRED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  FILE_TOO_LARGE: 413,
  INVALID_TRANSITION: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}
