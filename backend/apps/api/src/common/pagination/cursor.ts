import { AppError } from '../errors/app-error.js';

type Kind = 'string' | 'number';

/**
 * Checks that a decoded cursor has the shape the current sort needs. A cursor from
 * another sort, or a hand-made one, is a 400 with a code, never a 500 from the query.
 *
 *   const [afterId] = cursorValues(query.cursor, ['string']);
 */
export function cursorValues(
  cursor: readonly unknown[] | undefined,
  kinds: readonly Kind[],
): (string | number)[] | undefined {
  if (cursor === undefined) return undefined;
  const fits =
    cursor.length === kinds.length &&
    cursor.every((value, index) =>
      kinds[index] === 'number' ? Number.isSafeInteger(value) : typeof value === 'string',
    );
  if (!fits) {
    throw new AppError('VALIDATION_FAILED', 'Request validation failed', {
      fields: [
        {
          path: 'cursor',
          code: 'INVALID_FORMAT',
          params: { format: 'cursor' },
          message: 'Cursor does not match this list or sort; start again without it',
        },
      ],
    });
  }
  return [...cursor] as (string | number)[];
}
