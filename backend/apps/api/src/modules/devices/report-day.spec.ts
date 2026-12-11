import { describe, expect, it } from 'vitest';
import { reportDay } from './report-day.js';

const BEIRUT = 'Asia/Beirut';

describe('reportDay', () => {
  it('uses the Lebanon date, not the UTC date (winter, UTC+2)', () => {
    const lastSecond = reportDay(new Date('2026-12-10T21:59:59Z'), BEIRUT);
    expect(lastSecond).toEqual({
      day: '2026-12-10',
      resetsAt: new Date('2026-12-10T22:00:00Z'),
      secondsLeft: 1,
    });

    const midnight = reportDay(new Date('2026-12-10T22:00:00Z'), BEIRUT);
    expect(midnight.day).toBe('2026-12-11');
    expect(midnight.secondsLeft).toBe(86_400);
  });

  it('follows summer time (UTC+3)', () => {
    const result = reportDay(new Date('2026-07-01T20:30:00Z'), BEIRUT);
    expect(result).toEqual({
      day: '2026-07-01',
      resetsAt: new Date('2026-07-01T21:00:00Z'),
      secondsLeft: 1800,
    });
  });

  it('ignores milliseconds', () => {
    const result = reportDay(new Date('2026-12-10T21:59:58.900Z'), BEIRUT);
    expect(result.secondsLeft).toBe(2);
    expect(result.resetsAt).toEqual(new Date('2026-12-10T22:00:00Z'));
  });
});
