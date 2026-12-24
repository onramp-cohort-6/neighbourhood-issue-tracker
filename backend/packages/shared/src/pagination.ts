import { z } from 'zod';

/**
 * PAGINATION
 *
 * Every list is cursor-paginated (keyset), never OFFSET: page 500 costs the same as
 * page 1, and an item added while scrolling never shows up twice.
 *
 * The response is `{ items, nextCursor }`. Pass `nextCursor` back as `cursor` for the
 * next page; `null` means there are no more. The cursor is opaque: do not build or
 * parse it, it may change.
 */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** The values of the last item's sort key, e.g. `[upvoteCount, id]`. */
export type CursorValues = readonly (string | number)[];

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string {
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function encodeCursor(values: CursorValues): string {
  return toBase64Url(JSON.stringify(values));
}

/** The values inside a cursor, or null when it is not one this API made. */
export function decodeCursor(cursor: string): (string | number)[] | null {
  try {
    const values: unknown = JSON.parse(fromBase64Url(cursor));
    if (
      Array.isArray(values) &&
      values.length > 0 &&
      values.length <= 4 &&
      values.every((value) => typeof value === 'string' || typeof value === 'number')
    ) {
      return values;
    }
  } catch {
    // Falls through: not a cursor.
  }
  return null;
}

/** `cursor` and `limit` for any list endpoint. Spread into the endpoint's own query schema. */
export const pageQueryShape = {
  cursor: z
    .string()
    .max(500)
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value === '') return undefined;
      const values = decodeCursor(value);
      if (values === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'Not a cursor returned by this API',
          params: { code: 'INVALID_FORMAT', format: 'cursor' },
        });
        return z.NEVER;
      }
      return values;
    })
    .meta({ description: '`nextCursor` from the previous page. Leave out for the first page.' }),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .meta({ description: `Items per page (default ${DEFAULT_PAGE_SIZE}).` }),
};

export const pageQuerySchema = z.object(pageQueryShape);
export type PageQuery = z.output<typeof pageQuerySchema>;

/** Comma-separated list in a query string, e.g. `status=reported,acknowledged`. */
export function csvOf<T extends z.ZodType<string>>(item: T, max = MAX_PAGE_SIZE) {
  const list = z.array(item).min(1).max(max).optional();
  return (
    z
      .string()
      .optional()
      .transform((value) => (value ? value.split(',').map((part) => part.trim()) : undefined))
      // Any text may come in here: checking it is what the item schema is for.
      .pipe(list as unknown as z.ZodType<z.output<T>[] | undefined, string[] | undefined>)
  );
}

/** Free text to look for in an issue list. */
export const searchQuery = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((value) => (value === '' ? undefined : value))
  .meta({
    description: 'Text to find in the title (English, Arabic or French) or the reference code.',
    example: 'pothole',
  });

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** The response schema of a list endpoint. */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z
      .string()
      .nullable()
      .describe('Pass as `cursor` to get the next page. `null` when this is the last page.'),
  });
}

/**
 * Builds a page from rows fetched with `limit + 1`: the extra row only tells whether
 * there is a next page, and is not returned.
 */
export function toPage<Row, Item>(
  rows: readonly Row[],
  limit: number,
  toItem: (row: Row) => Item,
  cursorOf: (row: Row) => CursorValues,
): Page<Item> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows.at(-1);
  return {
    items: pageRows.map(toItem),
    nextCursor: hasMore && last !== undefined ? encodeCursor(cursorOf(last)) : null,
  };
}
