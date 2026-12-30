import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

export type SortDirection = 'asc' | 'desc';

/**
 * Keyset pagination: the rows after the cursor, for a sort over `columns` that all
 * go the same direction and end with a unique column (the ID).
 *
 *   where (upvote_count, id) < (12, 'iss_…')
 *
 * A row comparison, so PostgreSQL uses a composite index on the same columns and
 * page 500 is as fast as page 1. A computed sort key can be passed as SQL.
 */
export function afterCursor(
  columns: readonly (AnyPgColumn | SQL)[],
  values: readonly (string | number)[],
  direction: SortDirection,
): SQL {
  if (columns.length !== values.length) {
    throw new Error(`Cursor has ${values.length} values for ${columns.length} sort columns`);
  }
  const operator = direction === 'desc' ? sql.raw('<') : sql.raw('>');
  const left = sql.join(
    columns.map((column) => sql`${column}`),
    sql`, `,
  );
  const right = sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
  return sql`(${left}) ${operator} (${right})`;
}

export interface SortKey {
  by: AnyPgColumn | SQL;
  direction: SortDirection;
}

/**
 * The rows after the cursor for a sort whose keys do not all go the same way, where a
 * row comparison cannot say it: each key decides among the rows equal on the keys before
 * it. The last key must be unique.
 *
 *   where score < 90 or (score = 90 and upvotes < 2) or (score = 90 and upvotes = 2 and id > 'iss_…')
 */
export function afterKeys(keys: readonly SortKey[], values: readonly (string | number)[]): SQL {
  if (keys.length !== values.length) {
    throw new Error(`Cursor has ${values.length} values for ${keys.length} sort columns`);
  }
  const steps = keys.map((key, at) => {
    const equal = keys.slice(0, at).map((before, index) => sql`${before.by} = ${values[index]}`);
    const beyond = sql`${key.by} ${sql.raw(key.direction === 'desc' ? '<' : '>')} ${values[at]}`;
    return sql`(${sql.join([...equal, beyond], sql` and `)})`;
  });
  return sql`(${sql.join(steps, sql` or `)})`;
}

/** SQL for a geography point from coordinates. */
export function geoPoint(point: { lat: number; lng: number }): SQL {
  return sql`ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography`;
}

/** Selects the latitude and longitude of a geography column. */
export function latLngOf(column: AnyPgColumn) {
  return {
    lat: sql<number>`ST_Y(${column}::geometry)`.mapWith(Number),
    lng: sql<number>`ST_X(${column}::geometry)`.mapWith(Number),
  };
}
