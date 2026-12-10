import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { ErrorBody } from '@nit/shared';
import type { Response } from 'express';
import { normalizeError } from '../errors/normalize-error.js';
import type { RequestWithId } from '../middleware/request-id.middleware.js';

/** Turns every thrown error into the one error format, tagged with the request ID. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();
    const { status, code, message, details } = normalizeError(exception);

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.originalUrl} -> ${status} [${request.requestId}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ErrorBody = {
      error: { code, message, ...(details ? { details } : {}), requestId: request.requestId },
    };
    response.status(status).json(body);
  }
}
