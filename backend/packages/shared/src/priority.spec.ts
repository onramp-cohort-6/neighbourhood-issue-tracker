import { describe, expect, it } from 'vitest';
import { LIFE_SAFETY_FLOOR, issuePriority, priorityScore } from './priority.js';

describe('priority score', () => {
  it('scores a new, unnoticed, low issue near the bottom', () => {
    const { score, reasons } = priorityScore({
      severity: 'low',
      hazards: [],
      upvotes: 0,
      hoursOpen: 0,
    });
    expect(score).toBe(10);
    expect(reasons).toEqual([{ code: 'severity', points: 10 }]);
  });

  it('adds for a hazard, for upvotes and for waiting, each up to its weight', () => {
    const base = { severity: 'medium' as const, hazards: [], upvotes: 0, hoursOpen: 0 };
    expect(priorityScore(base).score).toBe(20);
    expect(priorityScore({ ...base, hazards: ['flooding'] }).score).toBe(45);
    expect(priorityScore({ ...base, upvotes: 20 }).score).toBe(40);
    expect(priorityScore({ ...base, upvotes: 2000 }).score).toBe(40);
    expect(priorityScore({ ...base, hoursOpen: 14 * 24 }).score).toBe(35);
    expect(priorityScore({ ...base, hoursOpen: 1000 * 24 }).score).toBe(35);
  });

  it('never lets a critical or life-threatening issue fall below the floor', () => {
    const fresh = { hazards: [], upvotes: 0, hoursOpen: 0 };
    expect(priorityScore({ ...fresh, severity: 'critical' }).score).toBe(LIFE_SAFETY_FLOOR);
    const electrical = priorityScore({ ...fresh, severity: 'low', hazards: ['electrical'] });
    expect(electrical.score).toBe(LIFE_SAFETY_FLOOR);
    expect(electrical.reasons[0]).toEqual({ code: 'life_safety_floor', points: 55 });
    // A hazard that cannot kill adds its points and no floor.
    expect(priorityScore({ ...fresh, severity: 'low', hazards: ['health_sanitation'] }).score).toBe(
      35,
    );
  });

  it('stays within 0 to 100 and treats broken counts as zero', () => {
    const top = priorityScore({
      severity: 'critical',
      hazards: ['fire_risk'],
      upvotes: 1e9,
      hoursOpen: 1e9,
    });
    expect(top.score).toBe(100);
    expect(
      priorityScore({ severity: 'low', hazards: [], upvotes: Number.NaN, hoursOpen: -5 }).score,
    ).toBe(10);
  });

  it('ages an open issue until now, and a closed one until it closed', () => {
    const reportedAt = new Date('2026-12-01T00:00:00Z');
    const now = new Date('2026-12-15T00:00:00Z');
    const issue = { severity: 'medium' as const, hazards: [], upvoteCount: 0, reportedAt };
    expect(issuePriority(issue, now).score).toBe(35);
    expect(
      issuePriority({ ...issue, resolvedAt: new Date('2026-12-01T00:00:00Z') }, now).score,
    ).toBe(20);
  });
});
