import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { issue } from './municipality/schema.js';
import { containsText } from './search.js';

describe('containsText', () => {
  it('looks in every column and takes wildcards literally', () => {
    const query = new PgDialect().sqlToQuery(
      containsText([issue.titleEn, issue.refCode], String.raw`50%_\x`)!,
    );
    expect(query.sql).toBe('("issue"."title_en" ilike $1 or "issue"."ref_code" ilike $2)');
    expect(query.params[0]).toBe(String.raw`%50\%\_\\x%`);
  });
});
