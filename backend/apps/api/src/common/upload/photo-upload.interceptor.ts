import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { REPORT_PHOTO_MAX_BYTES, REPORT_PHOTO_MAX_COUNT } from '@nit/shared';
import type { Request, Response } from 'express';
import multer, { MulterError } from 'multer';
import type { Observable } from 'rxjs';
import { AppError } from '../errors/app-error.js';

/** Multipart field that carries the photos. */
export const PHOTOS_FIELD = 'photos';

/**
 * Reads a multipart upload into memory with hard limits, before anything else looks
 * at it. Runs after the access guard, so an unauthorised caller's upload is never
 * parsed. Limit errors become the shared error codes:
 * - a photo over the size limit -> 413 FILE_TOO_LARGE with `details.maxBytes`
 * - too many photos -> 400 VALIDATION_FAILED on `photos` (TOO_BIG)
 *
 * One more file than allowed is accepted here, so "too many" is reported as a
 * validation error with the limit, not as an opaque parser error.
 */
@Injectable()
export class PhotoUploadInterceptor implements NestInterceptor {
  private readonly parse = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: REPORT_PHOTO_MAX_BYTES,
      files: REPORT_PHOTO_MAX_COUNT + 1,
      fields: 20,
      fieldSize: 16 * 1024,
      parts: 30,
    },
  }).array(PHOTOS_FIELD, REPORT_PHOTO_MAX_COUNT + 1);

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    await new Promise<void>((resolve, reject) => {
      this.parse(http.getRequest<Request>(), http.getResponse<Response>(), (error: unknown) =>
        error ? reject(toAppError(error)) : resolve(),
      );
    });
    return next.handle();
  }
}

function tooMany(): AppError {
  return new AppError('VALIDATION_FAILED', 'Request validation failed', {
    fields: [
      {
        path: PHOTOS_FIELD,
        code: 'TOO_BIG',
        params: { maximum: REPORT_PHOTO_MAX_COUNT, inclusive: true, kind: 'array' },
        message: `At most ${REPORT_PHOTO_MAX_COUNT} photos`,
      },
    ],
  });
}

function toAppError(error: unknown): AppError {
  if (error instanceof MulterError) {
    switch (error.code) {
      case 'LIMIT_FILE_SIZE':
        return new AppError('FILE_TOO_LARGE', 'A photo is over the size limit', {
          maxBytes: REPORT_PHOTO_MAX_BYTES,
        });
      case 'LIMIT_FILE_COUNT':
      case 'LIMIT_UNEXPECTED_FILE':
        return error.field && error.field !== PHOTOS_FIELD
          ? new AppError('BAD_REQUEST', `Unexpected file field "${error.field}"`)
          : tooMany();
      default:
        return new AppError('BAD_REQUEST', `Malformed upload: ${error.code}`);
    }
  }
  return new AppError('BAD_REQUEST', 'Malformed upload');
}
