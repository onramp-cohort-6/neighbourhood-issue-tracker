import { inspect } from 'node:util';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { QueryFailedError, withoutQueryParameters } from './query-error.js';

const WORDS = 'the hole is in front of my house, call me on 03 123 456';

/** What the database client throws for a row that breaks a check, as drizzle wraps it. */
function failedInsert(): DrizzleQueryError {
  const cause = Object.assign(
    new Error('new row for relation "issue" violates check constraint "issue_category_valid"'),
    { code: '23514', detail: `Failing row contains (iss_1, volcano, ${WORDS}).` },
  );
  return new DrizzleQueryError(
    'insert into "issue" ("id", "category", "description_en") values ($1, $2, $3)',
    ['iss_1', 'volcano', `first line\n${WORDS}`],
    cause,
  );
}

describe('withoutQueryParameters', () => {
  it('says what the database said, and nothing of what was sent', () => {
    // The error as it comes: its message is the SQL and every value.
    expect(failedInsert().message).toContain(WORDS);

    const safe = withoutQueryParameters(failedInsert());

    expect(safe).toBeInstanceOf(QueryFailedError);
    const error = safe as QueryFailedError;
    expect(error.message).toBe(
      'Query failed: new row for relation "issue" violates check constraint "issue_category_valid" (23514)',
    );
    expect(error.code).toBe('23514');
    expect(error.query).toContain('insert into "issue"');
    // Everything a logger or a queue may keep of it.
    const kept = [error.message, error.stack, String(error), JSON.stringify(error), inspect(error)];
    expect(kept.join('\n')).not.toContain(WORDS);
    expect(kept.join('\n')).not.toContain('first line');
  });

  it('still answers when the database gave no reason', () => {
    const bare = new DrizzleQueryError('select 1', [WORDS]);
    expect((withoutQueryParameters(bare) as Error).message).toBe('Query failed');
  });

  it('returns any other error as it is', () => {
    const other = new Error('connect ECONNREFUSED 127.0.0.1:5432');
    expect(withoutQueryParameters(other)).toBe(other);
    expect(withoutQueryParameters('text')).toBe('text');
    expect(withoutQueryParameters(undefined)).toBeUndefined();
  });

  it('leaves an error it already made alone', () => {
    const safe = withoutQueryParameters(failedInsert());
    expect(withoutQueryParameters(safe)).toBe(safe);
  });
});
