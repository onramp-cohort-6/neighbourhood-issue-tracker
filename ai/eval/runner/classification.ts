import {
  HAZARDS,
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  LIFE_SAFETY_FLOOR,
  analyzeReportResponseSchema,
  priorityScore,
  type Hazard,
  type IssueCategory,
  type IssueSeverity,
} from '@nit/shared';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import type { ClassificationCase } from './dataset.js';
import {
  accuracy,
  classScores,
  confusionMatrix,
  macroF1,
  percentile,
  reliabilityBands,
  reviewThresholds,
  type ClassScore,
  type ConfidencePoint,
  type Pair,
  type ReliabilityBand,
  type ReviewThreshold,
} from './metrics.js';

export interface Verdict {
  valid: boolean;
  category: IssueCategory;
  severity: IssueSeverity;
  /**
   * In a label: every hazard of the case, or left out when nobody labelled them. In an
   * answer: the hazards the engine gave, an empty list when it gave none. Results
   * recorded before 2026-12-30 do not have it.
   */
  hazards?: Hazard[];
}

export interface CaseResult {
  id: string;
  expected: Verdict;
  /** Null when there was no usable answer; `failure` says why. */
  predicted: Verdict | null;
  /** How sure the engine said it was, from 0 to 1. Null when it gave no usable answer. */
  confidence: number | null;
  /** `error`: the engine threw. `schema`: it answered outside the contract. */
  failure: 'error' | 'schema' | null;
  /** Why the engine threw, e.g. `timeout` or `bad_output: the answer was cut off`. */
  failureDetail?: string;
  latencyMs: number;
}

/** Text-only cases still need a photo link to satisfy the contract. Nothing fetches it yet. */
export const NO_PHOTO = 'eval://no-photo';

/**
 * Sends each case to the engine, one at a time, and keeps what it answered. An
 * answer counts only if the backend would accept it: it is checked with the same
 * contract schema the worker applies.
 */
export async function runClassification(
  cases: readonly ClassificationCase[],
  engine: CivicEngine,
): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const item of cases) {
    const started = performance.now();
    let predicted: Verdict | null = null;
    let confidence: number | null = null;
    let failure: CaseResult['failure'] = null;
    let failureDetail: string | undefined;
    try {
      const answer = analyzeReportResponseSchema.safeParse(
        await engine.analyzeReport({
          reportId: item.id,
          municipalityId: 'mun_eval',
          description: item.description,
          locale: item.locale,
          photoUrls: [item.image ?? NO_PHOTO],
          location: { lat: 33.89, lng: 35.5 },
        }),
      );
      if (answer.success) {
        const { valid, category, severity, hazards = [] } = answer.data;
        predicted = { valid, category, severity, hazards };
        confidence = answer.data.confidence;
      } else {
        failure = 'schema';
      }
    } catch (error) {
      failure = 'error';
      // Engine errors carry a reason code and never the content of a report.
      failureDetail = error instanceof Error ? error.message.slice(0, 120) : 'unknown';
    }
    results.push({
      id: item.id,
      expected: item.expected,
      predicted,
      confidence,
      failure,
      ...(failureDetail ? { failureDetail } : {}),
      latencyMs: Math.round(performance.now() - started),
    });
  }
  return results;
}

export interface ClassificationScores {
  cases: number;
  answered: number;
  errors: number;
  schemaFailures: number;
  /** Is a real issue kept, and is a non-issue caught? Over answered cases. */
  validity: {
    realIssues: number;
    keptAsValid: number;
    /** Share of real issues the engine did not reject. Target: at least 0.95. */
    recall: number;
    nonIssues: number;
    caughtAsInvalid: number;
  };
  /** Over cases labelled as real issues. A missing answer counts as wrong. */
  category: {
    accuracy: number;
    macroF1: number;
    perClass: ClassScore<IssueCategory>[];
    confusion: Record<IssueCategory, Record<IssueCategory | 'none', number>>;
  };
  /** Over answered real issues. */
  severity: {
    compared: number;
    exact: number;
    withinOneLevel: number;
    criticalExpected: number;
    criticalCaught: number;
  };
  /** Over answered real issues whose label lists hazards. */
  hazards: HazardScores;
  /** Does the stated confidence say anything about being right? Over answered cases. */
  calibration: {
    points: number;
    bands: ReliabilityBand[];
    thresholds: ReviewThreshold[];
  };
  latencyMs: { p50: number | null; p95: number | null };
}

export interface HazardScore {
  hazard: Hazard;
  /** Cases whose label lists it. */
  labelled: number;
  /** Of those, the cases where the engine gave it too. */
  found: number;
  /** Cases where the engine gave it and the label does not list it. */
  wrong: number;
}

export interface HazardScores {
  compared: number;
  perHazard: HazardScore[];
  /**
   * An issue that is critical or carries a hazard that can kill never scores below the
   * life-safety floor, so it arrives at the top of the staff list. `labelled`: the cases
   * that should, by their label. `reached`: the cases that would, by the answer.
   * `rightly` and `wrongly` split `reached` by the label.
   */
  floor: { labelled: number; reached: number; rightly: number; wrongly: number };
}

/** Would an issue with this verdict arrive at the floor? Asked of the backend's own function. */
function reachesFloor(verdict: Verdict): boolean {
  if (!verdict.valid) return false;
  const { score } = priorityScore({
    severity: verdict.severity,
    hazards: verdict.hazards ?? [],
    upvotes: 0,
    hoursOpen: 0,
  });
  return score >= LIFE_SAFETY_FLOOR;
}

export function scoreHazards(results: readonly CaseResult[]): HazardScores {
  const compared = results.flatMap((result) =>
    result.predicted && result.expected.valid && result.expected.hazards
      ? [{ expected: result.expected, predicted: result.predicted }]
      : [],
  );
  const lists = (verdict: Verdict, hazard: Hazard) => (verdict.hazards ?? []).includes(hazard);
  const count = (keep: (pair: (typeof compared)[number]) => boolean) =>
    compared.filter(keep).length;

  return {
    compared: compared.length,
    perHazard: HAZARDS.map((hazard) => ({
      hazard,
      labelled: count(({ expected }) => lists(expected, hazard)),
      found: count(
        ({ expected, predicted }) => lists(expected, hazard) && lists(predicted, hazard),
      ),
      wrong: count(
        ({ expected, predicted }) => !lists(expected, hazard) && lists(predicted, hazard),
      ),
    })),
    floor: {
      labelled: count(({ expected }) => reachesFloor(expected)),
      reached: count(({ predicted }) => reachesFloor(predicted)),
      rightly: count(
        ({ expected, predicted }) => reachesFloor(expected) && reachesFloor(predicted),
      ),
      wrongly: count(
        ({ expected, predicted }) => !reachesFloor(expected) && reachesFloor(predicted),
      ),
    },
  };
}

/** The "review below this confidence" rules that are compared. */
export const REVIEW_THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;

/**
 * An answer is right when it would not mislead staff about what the report is: a
 * non-issue is rejected, or a real issue is kept and given its category. Severity is
 * left out: the confidence the model states is about the category.
 */
export function isCorrect(result: CaseResult): boolean {
  if (!result.predicted) return false;
  if (!result.expected.valid) return !result.predicted.valid;
  return result.predicted.valid && result.predicted.category === result.expected.category;
}

/** The answered cases as (confidence, right or wrong). */
export function confidencePoints(results: readonly CaseResult[]): ConfidencePoint[] {
  return results.flatMap((result) =>
    result.predicted && result.confidence !== null
      ? [{ confidence: result.confidence, correct: isCorrect(result) }]
      : [],
  );
}

const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

export function scoreClassification(results: readonly CaseResult[]): ClassificationScores {
  const answered = results.filter((result) => result.predicted !== null);
  const real = results.filter((result) => result.expected.valid);
  const realAnswered = answered.filter((result) => result.expected.valid);
  const nonIssues = answered.filter((result) => !result.expected.valid);

  const categoryPairs: Pair<IssueCategory>[] = real.map((result) => ({
    expected: result.expected.category,
    predicted: result.predicted?.category ?? null,
  }));
  const perClass = classScores(ISSUE_CATEGORIES, categoryPairs);

  const level = (severity: IssueSeverity) => ISSUE_SEVERITIES.indexOf(severity);
  const distance = (result: CaseResult) =>
    Math.abs(level(result.expected.severity) - level((result.predicted as Verdict).severity));
  const critical = realAnswered.filter((result) => result.expected.severity === 'critical');

  const keptAsValid = realAnswered.filter((result) => result.predicted?.valid).length;
  const latencies = results.map((result) => result.latencyMs);
  const points = confidencePoints(results);

  return {
    cases: results.length,
    answered: answered.length,
    errors: results.filter((result) => result.failure === 'error').length,
    schemaFailures: results.filter((result) => result.failure === 'schema').length,
    validity: {
      realIssues: realAnswered.length,
      keptAsValid,
      recall: share(keptAsValid, realAnswered.length),
      nonIssues: nonIssues.length,
      caughtAsInvalid: nonIssues.filter((result) => result.predicted?.valid === false).length,
    },
    category: {
      accuracy: accuracy(categoryPairs),
      macroF1: macroF1(perClass),
      perClass,
      confusion: confusionMatrix(ISSUE_CATEGORIES, categoryPairs),
    },
    severity: {
      compared: realAnswered.length,
      exact: realAnswered.filter((result) => distance(result) === 0).length,
      withinOneLevel: realAnswered.filter((result) => distance(result) <= 1).length,
      criticalExpected: critical.length,
      criticalCaught: critical.filter((result) => result.predicted?.severity === 'critical').length,
    },
    hazards: scoreHazards(results),
    calibration: {
      points: points.length,
      bands: reliabilityBands(points),
      thresholds: reviewThresholds(points, REVIEW_THRESHOLDS),
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
  };
}
