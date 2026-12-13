import type { z } from 'zod';

/**
 * VALIDATION CODES
 *
 * The API never sends display text for a validation problem. It sends a code and
 * the numbers that go with it; the frontend builds the sentence in the user's
 * language, e.g. `TOO_SMALL` + `{ minimum: 3 }` -> "At least 3 characters".
 *
 * The same function runs in the browser, so a form can show the identical error
 * before the request is even sent.
 */
export const VALIDATION_CODES = {
  REQUIRED: { meaning: 'The field is missing.', params: '' },
  INVALID_TYPE: {
    meaning: 'Wrong kind of value, e.g. text where a number is expected.',
    params: '`expected`: the type wanted',
  },
  TOO_SMALL: {
    meaning: 'Number below the minimum, or text/list shorter than the minimum.',
    params: '`minimum`, `inclusive`, `kind` (number, string, array)',
  },
  TOO_BIG: {
    meaning: 'Number above the maximum, or text/list longer than the maximum.',
    params: '`maximum`, `inclusive`, `kind` (number, string, array)',
  },
  INVALID_FORMAT: {
    meaning: 'Text in the wrong format.',
    params: '`format`: email, url, uuid, datetime, ...',
  },
  INVALID_VALUE: {
    meaning: 'Not one of the allowed values.',
    params: '`allowed`: the accepted values',
  },
  UNKNOWN_FIELD: { meaning: 'A field the endpoint does not accept.', params: '`keys`' },
  ALREADY_EXISTS: {
    meaning: 'Another record already uses this value, e.g. an email or a slug.',
    params: '',
  },
  UNSUPPORTED_LANGUAGE: {
    meaning: 'A language code the platform does not support.',
    params: '`supported`: the accepted language codes',
  },
  AT_LEAST_ONE_LANGUAGE: {
    meaning: 'A multilingual field was sent with no language at all.',
    params: '`supported`: the accepted language codes',
  },
  INVALID: { meaning: 'Any other rule. Show a generic "invalid value" message.', params: '' },
} as const;

export type ValidationCode = keyof typeof VALIDATION_CODES;

export interface ValidationIssue {
  /** Dot path to the field, e.g. `location.lat`. Empty when the whole object is wrong. */
  path: string;
  code: ValidationCode;
  /** Values to put into the translated message. */
  params: Record<string, unknown>;
  /** English, for developers reading logs. Never show it to users. */
  message: string;
}

function valueAt(input: unknown, path: PropertyKey[]): unknown {
  let current = input;
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

function toIssue(issue: z.core.$ZodIssue, input: unknown): Omit<ValidationIssue, 'path'> {
  const { message } = issue;
  switch (issue.code) {
    case 'invalid_type':
      return valueAt(input, issue.path) === undefined
        ? { code: 'REQUIRED', params: {}, message }
        : { code: 'INVALID_TYPE', params: { expected: issue.expected }, message };
    case 'too_small':
      return {
        code: 'TOO_SMALL',
        params: { minimum: issue.minimum, inclusive: issue.inclusive ?? true, kind: issue.origin },
        message,
      };
    case 'too_big':
      return {
        code: 'TOO_BIG',
        params: { maximum: issue.maximum, inclusive: issue.inclusive ?? true, kind: issue.origin },
        message,
      };
    case 'invalid_format':
      return { code: 'INVALID_FORMAT', params: { format: issue.format }, message };
    case 'invalid_value':
      return { code: 'INVALID_VALUE', params: { allowed: issue.values }, message };
    case 'unrecognized_keys':
      return { code: 'UNKNOWN_FIELD', params: { keys: issue.keys }, message };
    case 'custom': {
      const { code, ...params } = (issue.params ?? {}) as { code?: string };
      return code !== undefined && code in VALIDATION_CODES
        ? { code: code as ValidationCode, params, message }
        : { code: 'INVALID', params: {}, message };
    }
    default:
      return { code: 'INVALID', params: {}, message };
  }
}

/** Turns a zod error into the codes the API returns. `input` is the value that was validated. */
export function toValidationIssues(error: z.ZodError, input: unknown): ValidationIssue[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), ...toIssue(issue, input) }));
}
