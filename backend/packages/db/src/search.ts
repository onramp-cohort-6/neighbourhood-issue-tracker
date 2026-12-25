import { or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * Rows where any of the columns contains the text, in any letter case. What the person
 * typed is matched literally: `%` and `_` are not wildcards.
 */
export function containsText(columns: readonly AnyPgColumn[], text: string): SQL | undefined {
  const pattern = `%${text.replace(/[\\%_]/g, String.raw`\$&`)}%`;
  return or(...columns.map((column) => sql`${column} ilike ${pattern}`));
}
