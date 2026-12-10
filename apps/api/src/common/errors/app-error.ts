import { ERROR_CODES, type ErrorCode } from '@nit/shared';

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
