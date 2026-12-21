import { describe, expect, it } from 'vitest';
import type { SummarizeDigestRequest } from '../contract/summarize-digest.js';
import { summarizeDigestResponseSchema } from '../contract/summarize-digest.js';
import {
  allowedNumbers,
  digestFigures,
  isQuietPeriod,
  quietDigest,
  templateDigest,
} from './digest-figures.js';
import { ungroundedNumbers } from './number-grounding.js';

const week: SummarizeDigestRequest = {
  municipalityId: 'mun_demo',
  period: { from: '2026-12-14', to: '2026-12-20' },
  totals: { reported: 42, resolved: 30, open: 57, overdue: 6 },
  previous: { reported: 35, resolved: 33 },
  medianHoursToResolve: 60,
  byCategory: [
    { category: 'pothole', reported: 17, resolved: 9 },
    { category: 'streetlight', reported: 11, resolved: 12 },
  ],
  overdueIssues: [
    {
      refCode: '7K3Q-9XPA',
      category: 'pothole',
      severity: 'high',
      title: { en: 'Deep pothole on Route 51', ar: 'حفرة عميقة على الطريق ٥١' },
      daysOpen: 19,
    },
  ],
  hotspots: [{ area: 'Sector 3', reported: 8 }],
};

const quiet: SummarizeDigestRequest = {
  ...week,
  totals: { reported: 0, resolved: 0, open: 0, overdue: 0 },
  previous: null,
  medianHoursToResolve: null,
  byCategory: [],
  overdueIssues: [],
  hotspots: [],
};

function texts(digest: ReturnType<typeof templateDigest>): string[] {
  return [digest.headline, digest.summary, ...digest.highlights.map((item) => item.text)].flatMap(
    (text) => Object.values(text),
  );
}

describe('digestFigures', () => {
  it('counts both ends of the period', () => {
    expect(digestFigures(week).periodDays).toBe(7);
    expect(
      digestFigures({ ...week, period: { from: '2026-12-20', to: '2026-12-20' } }).periodDays,
    ).toBe(1);
  });

  it('says which way each figure moved, by how much, and by what share of the period before', () => {
    expect(digestFigures(week).change).toEqual({
      reported: { direction: 'up', by: 7, percent: 20 },
      resolved: { direction: 'down', by: 3, percent: 9 },
    });
  });

  it('says a figure is unchanged', () => {
    const figures = digestFigures({ ...week, previous: { reported: 42, resolved: 33 } });
    expect(figures.change?.reported).toEqual({ direction: 'unchanged', by: 0, percent: 0 });
  });

  it('gives no percentage for a change from zero', () => {
    const figures = digestFigures({ ...week, previous: { reported: 0, resolved: 33 } });
    expect(figures.change?.reported).toEqual({ direction: 'up', by: 42, percent: null });
  });

  it('has no change when there is no period before', () => {
    expect(digestFigures({ ...week, previous: null }).change).toBeNull();
  });

  it('gives the issues resolved for every 100 reported, and none when nothing was reported', () => {
    expect(digestFigures(week).resolvedPer100Reported).toBe(71);
    const none = { ...week, totals: { ...week.totals, reported: 0 } };
    expect(digestFigures(none).resolvedPer100Reported).toBeNull();
  });

  it('gives the median in days, to one decimal', () => {
    expect(digestFigures(week).medianDaysToResolve).toBe(2.5);
    expect(digestFigures({ ...week, medianHoursToResolve: 100 }).medianDaysToResolve).toBe(4.2);
    expect(digestFigures({ ...week, medianHoursToResolve: null }).medianDaysToResolve).toBeNull();
  });
});

describe('allowedNumbers', () => {
  const allowed = allowedNumbers(week);

  it('holds every figure that was sent', () => {
    for (const sent of [42, 30, 57, 6, 35, 33, 60, 17, 9, 11, 12, 19, 8]) {
      expect(allowed).toContain(sent);
    }
  });

  it('holds the figures worked out from them', () => {
    // 7 days and up by 7, 20%, down by 3, 9%, 71 for every 100, 2.5 days.
    for (const derived of [7, 20, 3, 9, 71, 100, 2.5]) expect(allowed).toContain(derived);
  });

  it('holds the parts of the two dates', () => {
    for (const part of [2026, 12, 14, 20]) expect(allowed).toContain(part);
  });

  it('holds a number that is part of a title or an area name, in any script', () => {
    // "Route 51" in a title, in Western and in Arabic-Indic digits.
    expect(allowed).toContain(51);
    const named = { ...week, hotspots: [{ area: 'Block 88', reported: 8 }] };
    expect(allowedNumbers(named)).toContain(88);
    expect(allowed).not.toContain(88);
  });

  it('does not hold a figure nobody sent', () => {
    expect(allowed).not.toContain(43);
    expect(allowed).not.toContain(72);
  });

  it('leaves out 100 when there is no "for every 100" figure', () => {
    const none = { ...quiet, totals: { reported: 0, resolved: 4, open: 9, overdue: 1 } };
    expect(allowedNumbers(none)).not.toContain(100);
  });
});

describe('isQuietPeriod', () => {
  it('is a period with nothing reported, resolved or waiting', () => {
    expect(isQuietPeriod(quiet)).toBe(true);
  });

  it('is not quiet as soon as one figure is above zero', () => {
    for (const key of ['reported', 'resolved', 'open', 'overdue'] as const) {
      expect(isQuietPeriod({ ...quiet, totals: { ...quiet.totals, [key]: 1 } })).toBe(false);
    }
  });
});

describe('quietDigest', () => {
  it('is a valid digest in three languages with no number in it', () => {
    const digest = quietDigest();
    expect(summarizeDigestResponseSchema.safeParse(digest).success).toBe(true);
    expect(Object.keys(digest.headline)).toEqual(['en', 'ar', 'fr']);
    expect(texts(digest).flatMap((text) => ungroundedNumbers(text, []))).toEqual([]);
  });
});

describe('templateDigest', () => {
  const digest = templateDigest(week);

  it('is a valid digest in three languages', () => {
    expect(summarizeDigestResponseSchema.safeParse(digest).success).toBe(true);
    expect(Object.keys(digest.summary)).toEqual(['en', 'ar', 'fr']);
  });

  it('states the four totals in every language', () => {
    for (const summary of Object.values(digest.summary)) {
      for (const total of ['42', '30', '57', '6']) expect(summary).toContain(total);
    }
  });

  it('passes the same number check as a model-written digest', () => {
    const allowed = allowedNumbers(week);
    const invented = texts(digest).flatMap((text) =>
      ungroundedNumbers(text, allowed, ['7K3Q-9XPA']),
    );
    expect(invented).toEqual([]);
  });

  it('names an overdue issue with its code, only in the languages its title has', () => {
    expect(digest.highlights).toEqual([
      {
        text: {
          en: 'Deep pothole on Route 51 (days open: 19)',
          ar: 'حفرة عميقة على الطريق ٥١ (أيام منذ فتحها: 19)',
        },
        refCodes: ['7K3Q-9XPA'],
      },
    ]);
  });

  it('names at most three overdue issues', () => {
    const issue = week.overdueIssues[0]!;
    const many = { ...week, overdueIssues: [issue, issue, issue, issue, issue] };
    expect(templateDigest(many).highlights).toHaveLength(3);
  });

  it('is the fixed quiet text for a quiet period', () => {
    expect(templateDigest(quiet)).toEqual(quietDigest());
  });
});
