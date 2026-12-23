import { LIFE_SAFETY_HAZARDS } from './hazards.js';
import type { IssueSeverity } from './issue.js';

/**
 * PRIORITY SCORE
 *
 * Which open issue should staff look at first? A number from 0 to 100, and the
 * reasons that produced it, so the dashboard can explain the order it shows.
 *
 * A pure function: the same issue gives the same score, with no model and no clock.
 * The backend owns the inputs that change over time (upvotes, age), so the backend
 * computes it. Written by the AI side (`ai/src/domain/priority.ts`) and moved here
 * unchanged.
 *
 * THE WEIGHTS ARE STARTING HYPOTHESES. Nobody at a municipality has confirmed that
 * severity should count for twice what upvotes do. They are named constants so that
 * agreeing on other values is a one-line change.
 */
export const PRIORITY_WEIGHTS = { severity: 40, safety: 25, votes: 20, age: 15 } as const;

const SEVERITY_FACTOR: Record<IssueSeverity, number> = {
  low: 0.25,
  medium: 0.5,
  high: 0.75,
  critical: 1,
};

/** Upvotes count on a logarithmic scale: the tenth matters less than the first. */
export const UPVOTES_FOR_FULL_WEIGHT = 20;
/** An issue open for two weeks has waited as long as waiting can count. */
export const HOURS_FOR_FULL_WEIGHT = 14 * 24;
/** No critical or life-threatening issue scores below this, however new or unnoticed. */
export const LIFE_SAFETY_FLOOR = 90;

export interface PriorityInput {
  severity: IssueSeverity;
  /** Hazard codes from the analysis. Codes this function does not know still count as a hazard. */
  hazards: readonly string[];
  /** Residents who reported the same thing after the first. */
  upvotes: number;
  hoursOpen: number;
}

export const PRIORITY_REASON_CODES = [
  'severity',
  'safety_hazard',
  'upvotes',
  'age',
  'life_safety_floor',
] as const;

/** One part of the score, as a code the frontend translates. */
export interface PriorityReason {
  code: (typeof PRIORITY_REASON_CODES)[number];
  /** What this part added to the score. */
  points: number;
}

export interface Priority {
  /** 0 to 100, a whole number. */
  score: number;
  /** The parts that added something, largest first. */
  reasons: PriorityReason[];
}

/** A count that is missing, negative or not a number counts as zero. */
const atLeastZero = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

export function priorityScore(input: PriorityInput): Priority {
  const upvotes = atLeastZero(input.upvotes);
  const hoursOpen = atLeastZero(input.hoursOpen);

  const parts: PriorityReason[] = [
    { code: 'severity', points: PRIORITY_WEIGHTS.severity * SEVERITY_FACTOR[input.severity] },
    { code: 'safety_hazard', points: input.hazards.length > 0 ? PRIORITY_WEIGHTS.safety : 0 },
    {
      code: 'upvotes',
      points:
        PRIORITY_WEIGHTS.votes *
        Math.min(1, Math.log2(1 + upvotes) / Math.log2(1 + UPVOTES_FOR_FULL_WEIGHT)),
    },
    { code: 'age', points: PRIORITY_WEIGHTS.age * Math.min(1, hoursOpen / HOURS_FOR_FULL_WEIGHT) },
  ];
  const sum = parts.reduce((total, part) => total + part.points, 0);

  const lifeSafety =
    input.severity === 'critical' ||
    input.hazards.some((hazard) => (LIFE_SAFETY_HAZARDS as readonly string[]).includes(hazard));
  if (lifeSafety && sum < LIFE_SAFETY_FLOOR) {
    parts.push({ code: 'life_safety_floor', points: LIFE_SAFETY_FLOOR - sum });
  }

  const score = Math.round(parts.reduce((total, part) => total + part.points, 0));
  const reasons = parts
    .map((part) => ({ ...part, points: Math.round(part.points * 10) / 10 }))
    .filter((part) => part.points > 0)
    .sort((a, b) => b.points - a.points);
  return { score, reasons };
}

/** The score of an issue as it stands at `now`. A closed issue stops ageing when it closed. */
export function issuePriority(
  issue: {
    severity: IssueSeverity;
    hazards: readonly string[];
    upvoteCount: number;
    reportedAt: Date;
    resolvedAt?: Date | null;
  },
  now: Date = new Date(),
): Priority {
  const until = issue.resolvedAt ?? now;
  return priorityScore({
    severity: issue.severity,
    hazards: issue.hazards,
    upvotes: issue.upvoteCount,
    hoursOpen: (until.getTime() - issue.reportedAt.getTime()) / 3_600_000,
  });
}
