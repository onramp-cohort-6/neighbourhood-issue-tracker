import { HttpException } from '@nestjs/common';
import { TenantNotFoundError } from '@nit/db';
import type { ErrorCode } from '@nit/shared';
import { AppError } from './app-error.js';

export interface NormalizedError {
  status: number;
  code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'VERSION_CONFLICT',
  413: 'FILE_TOO_LARGE',
  429: 'RATE_LIMITED',
  503: 'SERVICE_UNAVAILABLE',
};

/**
 * Maps anything thrown to the single error format. Unknown errors become a generic
 * 500: their message may hold internals, so it is logged, never returned.
 */
export function normalizeError(exception: unknown): NormalizedError {
  if (exception instanceof AppError) {
    return {
      status: exception.status,
      code: exception.code,
      message: exception.message,
      details: exception.details,
    };
  }

  if (exception instanceof TenantNotFoundError) {
    return { status: 404, code: 'NOT_FOUND', message: 'Municipality not found' };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status >= 500 && status !== 503) {
      return { status, code: 'INTERNAL', message: 'Something went wrong' };
    }
    return {
      status,
      code: CODE_BY_STATUS[status] ?? 'BAD_REQUEST',
      message: exception.message,
    };
  }

  return { status: 500, code: 'INTERNAL', message: 'Something went wrong' };
}
