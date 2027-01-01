import { describe, expect, it } from 'vitest';
import { summarizeDigestRequestSchema } from './ai-contract.js';
import {
  DIGEST_HOTSPOTS_MAX,
  digestFigures,
  digestFiguresSchema,
  digestPeriod,
  type DigestIssue,
} from './digest.js';
import {
  DEFAULT_JOB_OPTIONS,
  DIGEST_RETRY_JOB_OPTIONS,
  FOLLOWER_EMAIL_JOB_OPTIONS,
  JOB_PAYLOADS,
} from './jobs.js';
import { QUEUES } from './queues.js';

const period = { from: '2026-12-21', to: '2026-12-27' };
let serial = 0;
/** An issue reported at noon (UTC) of `day`. */
function issue(day: string, fields: Partial<DigestIssue> = {}): DigestIssue {
  serial += 1;
  return {
    refCode: `7K3Q-${String(serial).padStart(4, '0')}`,
    category: 'pothole',
    severity: 'low',
    status: 'reported',
    title: { en: `Issue ${serial}` },
    reportedAt: new Date(`${day}T12:00:00Z`),
    resolvedAt: null,
    ...fields,
  };
}
const resolved = (day: string, hours: number, fields: Partial<DigestIssue> = {}) => {
  const reportedAt = new Date(`${day}T12:00:00Z`);
  const resolvedAt = new Date(reportedAt.getTime() + hours * 3600_000);
  return issue(day, { status: 'resolved', resolvedAt, ...fields });
};

describe('the weekly digest', () => {
  it('does not count a rejected report or a merged duplicate as reported', () => {
    const figures = digestFigures(
      [
        issue('2026-12-22'),
        issue('2026-12-22', { status: 'rejected' }),
        issue('2026-12-23', { status: 'duplicate', category: 'garbage' }),
        // The week before: one real issue, one rejected.
        issue('2026-12-15', { status: 'acknowledged' }),
        issue('2026-12-16', { status: 'rejected' }),
      ],
      period,
    );
    expect(figures.totals.reported).toBe(1);
    expect(figures.previous).toEqual({ reported: 1, resolved: 0 });
    expect(figures.byCategory).toEqual([{ category: 'pothole', reported: 1, resolved: 0 }]);
    expect(figures.topCategories).toEqual(['pothole']);
  });

  it('lets a digest job say which moment it was due at', () => {
    const payload = JOB_PAYLOADS[QUEUES.digest];
    const dueAt = '2026-12-28T06:00:00.000Z';
    expect(payload.parse({ municipalityId: 'mun_demo', dueAt })).toEqual({
      municipalityId: 'mun_demo',
      dueAt,
    });
    expect(payload.safeParse({ dueAt: 'last Monday' }).success).toBe(false);
    // More tries and longer waits than a job gets by default: a mail server is down for minutes.
    expect(DIGEST_RETRY_JOB_OPTIONS.attempts).toBeGreaterThan(DEFAULT_JOB_OPTIONS.attempts);
    expect(DIGEST_RETRY_JOB_OPTIONS.backoff.delay).toBeGreaterThanOrEqual(60_000);
  });

  it('keeps trying an email to a follower for about two hours', () => {
    const { attempts, backoff } = FOLLOWER_EMAIL_JOB_OPTIONS;
    // The waits between the tries: the first, then twice as long each time.
    const waits = Array.from({ length: attempts - 1 }, (_, n) => backoff.delay * 2 ** n);
    const covered = waits.reduce((sum, wait) => sum + wait, 0);
    expect(backoff.type).toBe('exponential');
    expect(covered).toBeGreaterThanOrEqual(2 * 3600_000);
    expect(covered).toBeLessThan(6 * 3600_000);
  });

  it('covers the seven days before the run, counted in Beirut', () => {
    // Monday 08:00 in Beirut (06:00 UTC): Monday to Sunday of the week before.
    expect(digestPeriod(new Date('2026-12-28T06:00:00Z'))).toEqual(period);
    // Sunday 23:30 UTC is already Monday in Beirut.
    expect(digestPeriod(new Date('2026-12-27T23:30:00Z'))).toEqual(period);
    expect(digestPeriod(new Date('2026-12-27T21:30:00Z')).to).toBe('2026-12-26');
  });

  it('counts the week, the week before, what is open and what is urgent', () => {
    const oldest = issue('2026-12-01', { severity: 'medium', category: 'garbage' });
    const urgent = issue('2026-12-10', { severity: 'critical', status: 'in_progress' });
    const figures = digestFigures(
      [
        oldest,
        urgent,
        issue('2026-12-21', { severity: 'high', category: 'streetlight' }),
        // Rejected: it was no issue, so it is not one of the week's new ones.
        issue('2026-12-23', { category: 'streetlight', status: 'rejected' }),
        issue('2026-12-27', { category: 'garbage' }),
        // 23:30 UTC on the 20th is the 21st in Beirut: inside the week.
        issue('2026-12-20', { reportedAt: new Date('2026-12-20T23:30:00Z') }),
        resolved('2026-12-22', 10),
        resolved('2026-12-18', 100, { category: 'garbage' }),
        resolved('2026-12-15', 30),
        // Reported the morning of the run: not part of the week.
        issue('2026-12-28', { severity: 'critical' }),
      ],
      period,
    );

    expect(figures.totals).toEqual({ reported: 4, resolved: 2, open: 5, overdue: 2 });
    expect(figures.previous).toEqual({ reported: 2, resolved: 1 });
    expect(figures.medianHoursToResolve).toBe(55);
    expect(figures.urgentOpen).toBe(2);
    expect(figures.byCategory).toEqual([
      { category: 'pothole', reported: 2, resolved: 1 },
      { category: 'garbage', reported: 1, resolved: 1 },
      { category: 'streetlight', reported: 1, resolved: 0 },
    ]);
    expect(figures.topCategories).toEqual(['pothole', 'garbage', 'streetlight']);
    // Overdue: open for 14 days or more, the most urgent first.
    expect(figures.overdueIssues.map((row) => [row.refCode, row.daysOpen])).toEqual([
      [urgent.refCode, 17],
      [oldest.refCode, 26],
    ]);
    // Whatever else a caller's rows hold stays out of the stored digest.
    expect(Object.keys(figures.overdueIssues[0]!).sort()).toEqual([
      'category',
      'daysOpen',
      'refCode',
      'severity',
      'title',
    ]);
    expect(figures.oldestOpen).toEqual({
      refCode: oldest.refCode,
      title: oldest.title,
      daysOpen: 26,
    });
  });

  it('is what the AI contract takes, also for a week in which nothing happened', () => {
    const empty = digestFigures([], period);
    expect(empty).toMatchObject({
      totals: { reported: 0, resolved: 0, open: 0, overdue: 0 },
      previous: null,
      medianHoursToResolve: null,
      byCategory: [],
      oldestOpen: null,
    });
    const many = Array.from({ length: 30 }, () => issue('2026-11-01'));
    for (const figures of [empty, digestFigures(many, period)]) {
      expect(digestFiguresSchema.safeParse(figures).success).toBe(true);
      const request = summarizeDigestRequestSchema.parse({
        municipalityId: 'mun_demo',
        ...figures,
      });
      expect(request).not.toHaveProperty('urgentOpen');
      expect(request.overdueIssues.length).toBeLessThanOrEqual(20);
    }
  });

  it('names the areas the new reports of the week came from, the busiest first', () => {
    const souk = { id: 'are_souk', name: 'Old Souk' };
    const harbour = { id: 'are_harbour', name: 'Harbour' };
    const hill = { id: 'are_hill', name: 'Hill' };
    // Two areas may carry the same name: they stay two.
    const otherHill = { id: 'are_hill_2', name: 'Hill' };
    const figures = digestFigures(
      [
        issue('2026-12-21', { area: harbour }),
        issue('2026-12-22', { area: harbour }),
        issue('2026-12-22', { area: souk }),
        issue('2026-12-23', { area: souk, status: 'acknowledged' }),
        resolved('2026-12-24', 5, { area: souk }),
        // Not issues of the week: a rejected report, a duplicate, the week before, no area.
        issue('2026-12-24', { area: souk, status: 'rejected' }),
        issue('2026-12-24', { area: souk, status: 'duplicate' }),
        issue('2026-12-15', { area: souk }),
        issue('2026-12-25'),
        issue('2026-12-25', { area: null }),
        // One report does not make a place a hotspot.
        issue('2026-12-26', { area: hill }),
        issue('2026-12-26', { area: otherHill }),
      ],
      period,
    );
    expect(figures.hotspots).toEqual([
      { area: 'Old Souk', reported: 3 },
      { area: 'Harbour', reported: 2 },
    ]);
    expect(
      summarizeDigestRequestSchema.safeParse({ municipalityId: 'm', ...figures }).success,
    ).toBe(true);

    const busy = Array.from({ length: DIGEST_HOTSPOTS_MAX + 2 }, (_, n) => ({
      id: `are_${n}`,
      name: `Area ${n}`,
    })).flatMap((area, n) => Array.from({ length: n + 2 }, () => issue('2026-12-22', { area })));
    const most = digestFigures(busy, period).hotspots;
    expect(most).toHaveLength(DIGEST_HOTSPOTS_MAX);
    expect(most[0]).toEqual({
      area: `Area ${DIGEST_HOTSPOTS_MAX + 1}`,
      reported: DIGEST_HOTSPOTS_MAX + 3,
    });
  });
});
