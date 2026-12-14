import { ERROR_CODES, type ErrorCode, type ValidationCode } from '@nit/shared';

/**
 * The one error services throw. Services never see HTTP: they name a code, and the
 * exception filter turns it into the status and the shared error body.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_CODES[code];
  }
}

/**
 * A validation failure found by a service (a taken email, a team that does not exist),
 * shaped exactly like the ones the zod pipe produces, so the frontend handles both alike.
 */
export function fieldError(
  path: string,
  code: ValidationCode,
  message: string,
  params: Record<string, unknown> = {},
): AppError {
  return new AppError('VALIDATION_FAILED', 'Request validation failed', {
    fields: [{ path, code, params, message }],
  });
}
