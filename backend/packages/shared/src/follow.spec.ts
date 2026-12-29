import { describe, expect, it } from 'vitest';
import {
  endsFollowing,
  followBodySchema,
  isNotifiedStatus,
  unsubscribeBodySchema,
} from './follow.js';
import { ISSUE_STATUSES } from './issue-status.js';

describe('following an issue', () => {
  it('stores an address in lower case and writes in Arabic unless told otherwise', () => {
    const body = followBodySchema.parse({ email: '  Layla@Example.ORG ' });
    expect(body).toEqual({ email: 'layla@example.org', locale: 'ar' });
  });

  it('tells followers about every status after "reported", and ends on the final ones', () => {
    expect(ISSUE_STATUSES.filter((status) => !isNotifiedStatus(status))).toEqual(['reported']);
    expect(isNotifiedStatus(null)).toBe(false);
    expect(ISSUE_STATUSES.filter(endsFollowing)).toEqual(['rejected', 'duplicate', 'cant_fix']);
  });

  it('accepts only a token shaped like the ones in the emails', () => {
    expect(unsubscribeBodySchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
    for (const token of ['', 'a'.repeat(42), `${'a'.repeat(42)}!`, 'a'.repeat(44)]) {
      expect(unsubscribeBodySchema.safeParse({ token }).success).toBe(false);
    }
  });
});
