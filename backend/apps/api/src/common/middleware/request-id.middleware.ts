import { runWithLogContext } from '@nit/logging';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

export interface RequestWithId extends Request {
  requestId: string;
}

/**
 * Gives every request an ID, returned as X-Request-Id and included in error bodies
 * and on every log line written while handling it, so a bug report with a request ID can be traced. Always generated here:
 * a client-supplied ID is not trusted.
 */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = `req_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  (req as RequestWithId).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  runWithLogContext({ requestId }, next);
}
