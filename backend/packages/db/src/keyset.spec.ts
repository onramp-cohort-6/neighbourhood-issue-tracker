import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { afterCursor } from './keyset.js';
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
});
