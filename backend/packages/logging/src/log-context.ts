import { AsyncLocalStorage } from 'node:async_hooks';

/** What every log line written while handling one request or one job carries. */
export interface LogContext {
  /** The request that started the work; a job keeps the ID of the request that queued it. */
  requestId?: string;
  jobId?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

/** Runs `work`, and everything it awaits, with this context on its log lines. */
export function runWithLogContext<T>(context: LogContext, work: () => T): T {
  return storage.run(context, work);
}

export function currentLogContext(): LogContext {
  return storage.getStore() ?? {};
}

/**
 * A job's data plus the ID of the request being handled, so the worker's log lines can
 * be found from the request. Job schemas ignore the extra field.
 */
export function withRequestId<T extends object>(data: T): T & { requestId?: string } {
  const { requestId } = currentLogContext();
  return requestId ? { ...data, requestId } : data;
}

/** The request ID `withRequestId` put on a job, if any. */
export function requestIdOf(data: unknown): string | undefined {
  const id = (data as { requestId?: unknown } | null | undefined)?.requestId;
  return typeof id === 'string' ? id : undefined;
}
