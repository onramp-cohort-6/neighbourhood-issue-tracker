import {
  ISSUE_CATEGORIES,
  ISSUE_SEVERITIES,
  analyzeReportResponseSchema,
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
  type ClassScore,
  type Pair,
} from './metrics.js';

export interface Verdict {
  valid: boolean;
  category: IssueCategory;
  severity: IssueSeverity;
}

export interface CaseResult {
  id: string;
  expected: Verdict;
  /** Null when there was no usable answer; `failure` says why. */
  predicted: Verdict | null;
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
        const { valid, category, severity } = answer.data;
        predicted = { valid, category, severity };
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
  latencyMs: { p50: number | null; p95: number | null };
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
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
  };
}
