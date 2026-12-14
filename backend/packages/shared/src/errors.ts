/**
 * Every API error has the same shape, so the frontend handles errors in one place:
 *
 *   { "error": { "code": "RATE_LIMITED", "message": "...", "details": {...}, "requestId": "req_..." } }
 *
 * The frontend translates by `code`. `message` is English, for developers only.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  /** Any other client error with no more specific code. */
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  INVALID_DEVICE_ID: 401,
  INVALID_SETUP_TOKEN: 400,
  CHALLENGE_REQUIRED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  ACCOUNT_DISABLED: 409,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FILE_TYPE: 415,
  INVALID_TRANSITION: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** What each code means and what the frontend should do. Shown in the API docs. */
export const ERROR_INFO: Record<ErrorCode, { meaning: string; frontend: string }> = {
  VALIDATION_FAILED: {
    meaning: 'The request has missing or invalid fields.',
    frontend: 'Show each entry of `details.fields` next to its field.',
  },
  BAD_REQUEST: {
    meaning: 'The request is malformed in a way no other code covers.',
    frontend: 'Show a generic error; this is usually a client bug.',
  },
  UNAUTHENTICATED: {
    meaning: 'Not signed in, or the session expired.',
    frontend: 'Refresh the session; if that fails, send the user to sign in.',
  },
  INVALID_CREDENTIALS: {
    meaning: 'Wrong email or password, or the account is disabled.',
    frontend: 'Show "wrong email or password" without saying which one.',
  },
  INVALID_DEVICE_ID: {
    meaning: 'The `X-Device-Id` header is missing, or was not issued by this server.',
    frontend: 'Get a new ID from `POST /v1/devices`, store it, and resend the request.',
  },
  CHALLENGE_REQUIRED: {
    meaning: 'The request looks automated and needs a bot check.',
    frontend: 'Show the challenge, then resend the request with its token.',
  },
  FORBIDDEN: {
    meaning: 'Signed in, but not allowed to do this.',
    frontend: 'Hide or disable the action.',
  },
  NOT_FOUND: {
    meaning: 'The item or route does not exist, or belongs to another municipality.',
    frontend: 'Show a not-found state.',
  },
  VERSION_CONFLICT: {
    meaning: 'Someone else changed the item first.',
    frontend: 'Reload the item and let the user retry.',
  },
  ACCOUNT_DISABLED: {
    meaning: 'The account is deactivated, so it cannot get a setup link.',
    frontend: 'Offer to reactivate the staff member first.',
  },
  INVALID_SETUP_TOKEN: {
    meaning: 'The setup link is unknown, already used, replaced by a newer one, or expired.',
    frontend: 'Tell the person to ask their manager for a new link.',
  },
  FILE_TOO_LARGE: {
    meaning: 'An uploaded file is over the size limit.',
    frontend: 'Tell the user the limit from `details`.',
  },
  UNSUPPORTED_FILE_TYPE: {
    meaning: 'An uploaded file is not one of the accepted types.',
    frontend: 'Tell the user which types are accepted, from `details.accepted`.',
  },
  INVALID_TRANSITION: {
    meaning: 'The issue cannot move to that status from its current one.',
    frontend: 'Reload the item and its allowed moves.',
  },
  RATE_LIMITED: {
    meaning: 'Too many requests, or the daily report limit is reached.',
    frontend: 'Show the limit and wait for the `Retry-After` header.',
  },
  INTERNAL: {
    meaning: 'Unexpected server error.',
    frontend: 'Retry once, then show an error with the `requestId`.',
  },
  SERVICE_UNAVAILABLE: {
    meaning: 'A dependency (database, queue) is down.',
    frontend: 'Retry shortly.',
  },
};

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    requestId: string;
  };
}
