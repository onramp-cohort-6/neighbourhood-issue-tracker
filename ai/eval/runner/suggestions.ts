import type { IssueCategory } from '@nit/shared';
import type { CategorySuggester } from '../../src/ports/category-suggester.js';
import type { ClassificationCase } from './dataset.js';
import { percentile } from './metrics.js';

/**
 * THE SUGGESTIONS SUITE: is the category suggested from the text alone the right
 * one, and is it there in time for a form?
 *
 * The cases are the text cases of a classification dataset. A case that is not a
 * civic issue expects no suggestion.
 */

/** Longer than this and a form has stopped waiting (the plan's target). */
export const FAST_ENOUGH_MS = 2000;

export interface SuggestionRow {
  id: string;
  locale: string;
  expected: IssueCategory | null;
  /** Undefined: the call failed. */
  suggested?: IssueCategory | null;
  confidence?: number;
  latencyMs: number;
  error?: string;
}

/** The category a form should preselect for a case: none for what is not an issue. */
export function expectedSuggestion(item: ClassificationCase): IssueCategory | null {
  return item.expected.valid ? item.expected.category : null;
}

export async function runSuggestions(
  cases: readonly ClassificationCase[],
  suggester: CategorySuggester,
): Promise<SuggestionRow[]> {
  const rows: SuggestionRow[] = [];
  for (const item of cases) {
    if (!item.description) continue;
    const started = Date.now();
    const row = { id: item.id, locale: item.locale, expected: expectedSuggestion(item) };
    try {
      const { category, confidence } = await suggester.suggestCategory({
        description: item.description,
        locale: item.locale as 'en' | 'ar' | 'fr',
      });
      rows.push({ ...row, suggested: category, confidence, latencyMs: Date.now() - started });
    } catch (error) {
      rows.push({ ...row, latencyMs: Date.now() - started, error: (error as Error).message });
    }
  }
  return rows;
}

export interface SuggestionScores {
  cases: number;
  /** The suggestion is the expected category, or none where none was expected. */
  right: number;
  /** A category was suggested and it is not the expected one: the form misleads. */
  wrong: number;
  /** Nothing was suggested where a category was expected: the form only helps less. */
  withheld: number;
  failed: number;
  latencyMs: { p50: number | null; p95: number | null };
  fastEnough: number;
}

export function scoreSuggestions(rows: readonly SuggestionRow[]): SuggestionScores {
  const answered = rows.filter((row) => row.suggested !== undefined);
  const latencies = rows.map((row) => row.latencyMs);
  return {
    cases: rows.length,
    right: answered.filter((row) => row.suggested === row.expected).length,
    wrong: answered.filter((row) => row.suggested !== null && row.suggested !== row.expected)
      .length,
    withheld: answered.filter((row) => row.suggested === null && row.expected !== null).length,
    failed: rows.length - answered.length,
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
    fastEnough: rows.filter((row) => row.latencyMs <= FAST_ENOUGH_MS).length,
  };
}

export interface SuggestionsResult {
  suite: 'suggestions';
  date: string;
  split: string;
  includesTestSplit: boolean;
  target: { name: string; model: string | null; promptVersion: string | null };
  dataset: { file: string; sha256: string };
  scores: SuggestionScores;
  costUsd: number;
  cases: SuggestionRow[];
}

const shown = (category: IssueCategory | null | undefined) =>
  category === undefined ? 'no answer' : (category ?? '(none)');

export function suggestionsMarkdown(result: SuggestionsResult): string {
  const { scores } = result;
  const timed = result.target.model !== null;
  return [
    `# Category suggested from the text alone: ${result.target.model ?? result.target.name}, ${result.date}`,
    '',
    `${result.target.promptVersion ? `Prompt ${result.target.promptVersion}; the` : 'The'} ${scores.cases} text cases of the ${result.split} split of ${result.dataset.file}.`,
    '',
    '| | Cases |',
    '| - | ----- |',
    `| Right (the expected category, or none where none was expected) | ${scores.right} of ${scores.cases} |`,
    `| Wrong category suggested (the form would mislead) | ${scores.wrong} |`,
    `| Nothing suggested where a category was expected | ${scores.withheld} |`,
    `| No answer | ${scores.failed} |`,
    ...(timed
      ? [
          `| Answered within ${FAST_ENOUGH_MS} ms | ${scores.fastEnough} of ${scores.cases} |`,
          '',
          `Time for one suggestion: median ${scores.latencyMs.p50} ms, 95th percentile ${scores.latencyMs.p95} ms. Cost of the run: $${result.costUsd.toFixed(4)}.`,
        ]
      : []),
    '',
    'A handful of short texts written for this project: these counts show whether the',
    'suggestion works, not how often it would be right for real residents.',
    '',
    '| Case | Language | Expected | Suggested | Confidence | ms |',
    '| ---- | -------- | -------- | --------- | ---------- | -- |',
    ...result.cases.map(
      (row) =>
        `| ${row.id} | ${row.locale} | ${shown(row.expected)} | ${shown(row.suggested)}${row.suggested !== undefined && row.suggested !== row.expected ? ' **differs**' : ''} | ${row.confidence ?? '-'} | ${row.latencyMs} |`,
    ),
    '',
  ].join('\n');
}
