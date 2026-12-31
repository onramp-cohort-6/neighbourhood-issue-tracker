/**
 * A FAILED QUERY, WITHOUT WHAT WAS SENT
 *
 * The message of a failed query is its SQL followed by every parameter value. For the
 * insert of an issue that is the title, the resident's words and the vector; for an
 * account, the email. Logs, `report.last_error` and the queue (which keeps the message
 * and the stack of a failed job for 14 days) must not hold those.
 *
 * `withoutQueryParameters` turns such an error into one that says what the database
 * said (`violates check constraint "issue_category_valid"`) and nothing of what was
 * sent. The database's `detail` is left out too: it quotes the failing row.
 */
export class QueryFailedError extends Error {
  constructor(
    reason: string | undefined,
    /** The database's error code (SQLSTATE), such as `23514` for a check constraint. */
    readonly code: string | undefined,
    /** The SQL with its placeholders (`$1`), for the logs of a server error. No values. */
    readonly query: string,
  ) {
    super(['Query failed', reason].filter(Boolean).join(': ') + (code ? ` (${code})` : ''));
    this.name = 'QueryFailedError';
    // Not listed by JSON.stringify or a logger that prints an error's own fields.
    Object.defineProperty(this, 'query', { enumerable: false });
  }
}

/** The shape of the error the query builder throws; it is matched by shape, not by class. */
function isFailedQuery(error: unknown): error is Error & { query: string; params: unknown[] } {
  return (
    error instanceof Error &&
    !(error instanceof QueryFailedError) &&
    typeof (error as { query?: unknown }).query === 'string' &&
    Array.isArray((error as { params?: unknown }).params)
  );
}

/**
 * The same error without the values of its query. Any other error is returned as it is.
 * The new error has a stack of its own and no `cause`: both would carry the values.
 */
export function withoutQueryParameters(error: unknown): unknown {
  if (!isFailedQuery(error)) return error;
  const cause = error.cause as { message?: unknown; code?: unknown } | undefined;
  return new QueryFailedError(
    typeof cause?.message === 'string' ? cause.message : undefined,
    typeof cause?.code === 'string' ? cause.code : undefined,
    error.query,
  );
}
