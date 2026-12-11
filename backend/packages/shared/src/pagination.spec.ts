import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, pageQuerySchema, toPage } from './pagination.js';

describe('cursor pagination', () => {
  it('round-trips cursor values, including non-ASCII text', () => {
    const values = [12, 'iss_01jf3k8q2m7x9v4t6r1p0s5n8b', 'طرقات'];
    expect(decodeCursor(encodeCursor(values))).toEqual(values);
  });

  it('refuses anything that is not a cursor', () => {
    expect(decodeCursor('not base64 !!')).toBeNull();
    expect(decodeCursor(encodeCursor([]))).toBeNull();
    expect(decodeCursor(btoa('{"a":1}'))).toBeNull();
  });

  it('returns a validation code for a forged cursor', () => {
    const result = pageQuerySchema.safeParse({ cursor: 'garbage!' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['cursor'],
      params: { code: 'INVALID_FORMAT', format: 'cursor' },
    });
  });

  it('defaults and caps the page size', () => {
    expect(pageQuerySchema.parse({}).limit).toBe(20);
    expect(pageQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });

  it('uses the extra row only to know there is a next page', () => {
    const rows = [{ id: 'c' }, { id: 'b' }, { id: 'a' }];
    const page = toPage(
      rows,
      2,
      (row) => row.id,
      (row) => [row.id],
    );
    expect(page.items).toEqual(['c', 'b']);
    expect(decodeCursor(page.nextCursor as string)).toEqual(['b']);

    expect(
      toPage(
        rows,
        3,
        (row) => row.id,
        (row) => [row.id],
      ).nextCursor,
    ).toBeNull();
  });
});
