import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { afterCursor, afterKeys } from './keyset.js';
import { issue } from './municipality/schema.js';

const dialect = new PgDialect();

describe('keyset pagination', () => {
  it('compares the sort key as a row, newest first', () => {
    const query = dialect.sqlToQuery(
      afterCursor([issue.upvoteCount, issue.id], [12, 'iss_x'], 'desc'),
    );
    expect(query.sql).toBe('("issue"."upvote_count", "issue"."id") < ($1, $2)');
    expect(query.params).toEqual([12, 'iss_x']);
  });

  it('uses > for ascending sorts', () => {
    const query = dialect.sqlToQuery(afterCursor([issue.id], ['iss_x'], 'asc'));
    expect(query.sql).toBe('("issue"."id") > ($1)');
  });

  it('refuses a cursor that does not fit the sort', () => {
    expect(() => afterCursor([issue.id], [1, 'iss_x'], 'desc')).toThrow(/2 values for 1/);
  });

  it('pages a sort whose keys go different ways: each key decides where the ones before are equal', () => {
    const query = dialect.sqlToQuery(
      afterKeys(
        [
          { by: issue.priorityScore, direction: 'desc' },
          { by: issue.upvoteCount, direction: 'desc' },
          { by: issue.id, direction: 'asc' },
        ],
        [90, 2, 'iss_x'],
      ),
    );
    expect(query.sql).toBe(
      '(("issue"."priority_score" < $1) or ("issue"."priority_score" = $2 and "issue"."upvote_count" < $3) or ("issue"."priority_score" = $4 and "issue"."upvote_count" = $5 and "issue"."id" > $6))',
    );
    expect(query.params).toEqual([90, 90, 2, 90, 2, 'iss_x']);
    expect(() => afterKeys([{ by: issue.id, direction: 'asc' }], [1, 'iss_x'])).toThrow(
      /2 values for 1/,
    );
  });
});
