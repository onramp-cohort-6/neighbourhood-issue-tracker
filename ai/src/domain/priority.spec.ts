import { describe, expect, it } from 'vitest';
import {
  HOURS_FOR_FULL_WEIGHT,
  LIFE_SAFETY_FLOOR,
  UPVOTES_FOR_FULL_WEIGHT,
  priorityScore,
  type PriorityInput,
} from './priority.js';

/** A new, unnoticed, harmless issue: only its severity counts. */
function issue(change: Partial<PriorityInput> = {}): PriorityInput {
  return { severity: 'low', hazards: [], upvotes: 0, hoursOpen: 0, ...change };
}

const points = (input: PriorityInput, code: string) =>
  priorityScore(input).reasons.find((reason) => reason.code === code)?.points;

describe('severity', () => {
  it.each([
    ['low', 10],
    ['medium', 20],
    ['high', 30],
  ] as const)('%s alone scores %i', (severity, score) => {
    expect(priorityScore(issue({ severity })).score).toBe(score);
  });

  it('critical is lifted to the floor even when nothing else is known', () => {
    const { score, reasons } = priorityScore(issue({ severity: 'critical' }));
    expect(score).toBe(LIFE_SAFETY_FLOOR);
    expect(reasons.map((reason) => reason.code)).toEqual(['life_safety_floor', 'severity']);
  });
});

describe('upvotes', () => {
  it('add nothing at zero', () => {
    expect(points(issue(), 'upvotes')).toBeUndefined();
  });

  it('count less and less: the first adds more than the tenth', () => {
    const first = points(issue({ upvotes: 1 }), 'upvotes') as number;
    const tenth =
      (points(issue({ upvotes: 10 }), 'upvotes') as number) -
      (points(issue({ upvotes: 9 }), 'upvotes') as number);
    expect(first).toBeGreaterThan(tenth);
  });

  it('stop counting at the cap, however many there are', () => {
    expect(points(issue({ upvotes: UPVOTES_FOR_FULL_WEIGHT }), 'upvotes')).toBe(20);
    expect(points(issue({ upvotes: 5000 }), 'upvotes')).toBe(20);
  });

  it.each([-3, Number.NaN, Number.NEGATIVE_INFINITY])('treat %s as zero', (upvotes) => {
    expect(priorityScore(issue({ upvotes })).score).toBe(10);
  });
});

describe('age', () => {
  it('counts in proportion to the time open', () => {
    expect(points(issue({ hoursOpen: HOURS_FOR_FULL_WEIGHT / 2 }), 'age')).toBe(7.5);
  });

  it('stops counting after two weeks', () => {
    expect(points(issue({ hoursOpen: HOURS_FOR_FULL_WEIGHT }), 'age')).toBe(15);
    expect(points(issue({ hoursOpen: HOURS_FOR_FULL_WEIGHT * 10 }), 'age')).toBe(15);
  });
});

describe('hazards', () => {
  it('any hazard adds the safety weight once, however many are listed', () => {
    const one = priorityScore(issue({ hazards: ['health_sanitation'] }));
    const two = priorityScore(issue({ hazards: ['health_sanitation', 'blocked_access'] }));
    expect(one.score).toBe(35);
    expect(two.score).toBe(35);
  });

  it.each(['traffic_hazard', 'electrical', 'fire_risk', 'structural'])(
    '%s lifts a minor issue to the floor',
    (hazard) => {
      expect(priorityScore(issue({ hazards: [hazard] })).score).toBe(LIFE_SAFETY_FLOOR);
    },
  );

  it.each(['pedestrian_hazard', 'flooding', 'health_sanitation', 'blocked_access'])(
    '%s does not',
    (hazard) => {
      expect(priorityScore(issue({ hazards: [hazard] })).score).toBeLessThan(LIFE_SAFETY_FLOOR);
    },
  );

  it('a code added later still counts as a hazard', () => {
    expect(priorityScore(issue({ hazards: ['gas_leak'] })).score).toBe(35);
  });
});

describe('the floor', () => {
  it('adds nothing to an issue already above it', () => {
    const { score, reasons } = priorityScore(
      issue({ severity: 'critical', hazards: ['electrical'], upvotes: 20, hoursOpen: 400 }),
    );
    expect(score).toBe(100);
    expect(reasons.map((reason) => reason.code)).not.toContain('life_safety_floor');
  });
});

describe('the order of two issues', () => {
  it('exposed wires reported an hour ago come before a pothole many people have complained about', () => {
    const wires = priorityScore(
      issue({ severity: 'high', hazards: ['electrical'], upvotes: 0, hoursOpen: 1 }),
    );
    const pothole = priorityScore(
      issue({ severity: 'medium', hazards: [], upvotes: 15, hoursOpen: 200 }),
    );
    expect(wires.score).toBeGreaterThan(pothole.score);
  });

  it('of two equal potholes, the one with more upvotes comes first', () => {
    const noticed = priorityScore(issue({ severity: 'medium', upvotes: 6 }));
    const unnoticed = priorityScore(issue({ severity: 'medium', upvotes: 0 }));
    expect(noticed.score).toBeGreaterThan(unnoticed.score);
  });
});

describe('the reasons', () => {
  it('add up to the score and are listed largest first', () => {
    const { score, reasons } = priorityScore(
      issue({ severity: 'high', hazards: ['flooding'], upvotes: 3, hoursOpen: 48 }),
    );
    const total = reasons.reduce((sum, reason) => sum + reason.points, 0);
    expect(Math.abs(total - score)).toBeLessThan(1);
    expect(reasons.map((reason) => reason.points)).toEqual(
      [...reasons.map((reason) => reason.points)].sort((a, b) => b - a),
    );
  });
});
