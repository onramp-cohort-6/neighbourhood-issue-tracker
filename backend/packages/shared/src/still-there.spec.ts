import { describe, expect, it } from 'vitest';
import { isStillThereDue, stillThereBodySchema, toStillThere } from './still-there.js';
import { DAY_MS } from './time.js';

const now = new Date('2026-12-29T10:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
const issue = (
  reported: number,
  confirmed: number | null = null,
  status = 'reported' as const,
) => ({
  status,
  reportedAt: ago(reported),
  confirmedAt: confirmed === null ? null : ago(confirmed),
});

describe('"is it still there?"', () => {
  it('is due once an open issue was neither reported nor confirmed for the set time', () => {
    expect(isStillThereDue(issue(13.9), 14, now)).toBe(false);
    expect(isStillThereDue(issue(14), 14, now)).toBe(true);
    // A resident said yes three days ago: the clock started again.
    expect(isStillThereDue(issue(40, 3), 14, now)).toBe(false);
    expect(isStillThereDue(issue(40, 14), 14, now)).toBe(true);
    // The setting decides how long.
    expect(isStillThereDue(issue(8), 7, now)).toBe(true);
  });

  it('is never due for an issue that is not open', () => {
    for (const status of ['acknowledged', 'in_progress'] as const) {
      expect(isStillThereDue({ ...issue(30), status }, 14, now)).toBe(true);
    }
    for (const status of ['resolved', 'rejected', 'duplicate', 'cant_fix'] as const) {
      expect(isStillThereDue({ ...issue(30), status }, 14, now)).toBe(false);
    }
  });

  it('returns the counts with the time of the last answer, and takes yes or no only', () => {
    const row = { ...issue(1), stillThereYes: 2, stillThereNo: 1, stillThereAnswerAt: ago(1) };
    expect(toStillThere(row, 14)).toEqual({
      due: false,
      yes: 2,
      no: 1,
      lastAnswerAt: ago(1).toISOString(),
    });
    expect(toStillThere({ ...row, stillThereAnswerAt: null }, 14).lastAnswerAt).toBeNull();
    expect(stillThereBodySchema.safeParse({ answer: 'no' }).success).toBe(true);
    for (const body of [{ answer: 'maybe' }, {}, { answer: 'yes', note: 'x' }]) {
      expect(stillThereBodySchema.safeParse(body).success).toBe(false);
    }
  });
});
