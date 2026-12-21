import { createHash } from 'node:crypto';
import { CORE_LOCALES, type CoreLocale } from '@nit/shared';
import { z } from 'zod';
import {
  summarizeDigestRequestSchema,
  summarizeDigestResponseSchema,
  type SummarizeDigestRequest,
  type SummarizeDigestResponse,
} from '../../src/contract/summarize-digest.js';
import { allowedNumbers, isQuietPeriod } from '../../src/domain/digest-figures.js';
import { numbersIn, ungroundedNumbers } from '../../src/domain/number-grounding.js';
import type { DigestWriter } from '../../src/ports/digest-writer.js';
import { SPLITS, type Split } from './dataset.js';
import { percentile } from './metrics.js';
import type { Usage } from './report.js';

/**
 * THE DIGEST SUITE: does the weekly digest say only what the figures say?
 *
 * A case is one period of one made-up municipality, exactly as the backend would
 * send it. There is no "expected text": what is checked is what can be checked by
 * code. Whether the Arabic and the French read well is for a person, so the report
 * prints every text in full.
 */
const caseSchema = z
  .object({
    id: z.string().min(1),
    split: z.enum(SPLITS),
    request: summarizeDigestRequestSchema,
    /** What the case is there to exercise. */
    note: z.string().optional(),
    source: z.string().min(1),
  })
  .strict();

export type DigestCase = z.infer<typeof caseSchema>;

export interface DigestDataset {
  file: string;
  sha256: string;
  cases: DigestCase[];
}

export function parseDigestDataset(text: string, file: string): DigestDataset {
  const cases: DigestCase[] = [];
  const ids = new Set<string>();
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    const where = `${file}, line ${index + 1}`;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new Error(`${where}: not valid JSON`);
    }
    const parsed = caseSchema.safeParse(json);
    if (!parsed.success) throw new Error(`${where}:\n${z.prettifyError(parsed.error)}`);
    if (ids.has(parsed.data.id))
      throw new Error(`${file}: the id "${parsed.data.id}" appears twice`);
    ids.add(parsed.data.id);
    cases.push(parsed.data);
  });
  return { file, sha256: createHash('sha256').update(text).digest('hex'), cases };
}

/** The limits the prompt sets. Counted in words, as a reader would. */
export const HEADLINE_WORD_LIMIT = 12;
export const SUMMARY_WORD_LIMIT = 120;

/**
 *   written    a digest was answered
 *   refused    the model's text was thrown away by our own checks (the caller gets 502)
 *   no_answer  anything else: the provider failed, or the answer was outside the schema
 */
export type DigestOutcome = 'written' | 'refused' | 'no_answer';

export interface DigestCaseResult {
  id: string;
  /** A quiet period is answered with fixed text; no model is asked. */
  quiet: boolean;
  outcome: DigestOutcome;
  failureDetail?: string;
  /** Numbers the writer's own check refused in this case. */
  refusedNumbers: number;
  /** Numbers still in the answered text that were not supplied. Must be 0. */
  ungroundedNumbers?: number;
  /** Reference codes in the answer that were not in the request. Must be 0. */
  unknownRefCodes?: number;
  /** Languages in which both the headline and the summary exist. */
  languages?: CoreLocale[];
  words?: Partial<Record<CoreLocale, { headline: number; summary: number }>>;
  /** Of the four totals above zero, how many each language's text states. */
  totalsStated?: Partial<Record<CoreLocale, number>>;
  totalsToState?: number;
  highlights?: number;
  digest?: SummarizeDigestResponse;
  latencyMs: number;
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

function textsIn(digest: SummarizeDigestResponse, locale: CoreLocale): string[] {
  return [digest.headline, digest.summary, ...digest.highlights.map((item) => item.text)]
    .map((text) => text[locale])
    .filter((text): text is string => typeof text === 'string');
}

/** What can be said of an answered digest without reading it. */
export function measureDigest(
  request: SummarizeDigestRequest,
  digest: SummarizeDigestResponse,
): Required<
  Pick<
    DigestCaseResult,
    | 'ungroundedNumbers'
    | 'unknownRefCodes'
    | 'languages'
    | 'words'
    | 'totalsStated'
    | 'totalsToState'
    | 'highlights'
  >
> {
  const sent = request.overdueIssues.map((issue) => issue.refCode);
  const allowed = allowedNumbers(request);
  const toState = Object.values(request.totals).filter((total) => total > 0);
  const languages = CORE_LOCALES.filter(
    (locale) => digest.headline[locale] && digest.summary[locale],
  );
  const measured: ReturnType<typeof measureDigest> = {
    ungroundedNumbers: 0,
    unknownRefCodes: digest.highlights
      .flatMap((item) => item.refCodes)
      .filter((code) => !sent.includes(code)).length,
    languages,
    words: {},
    totalsStated: {},
    totalsToState: toState.length,
    highlights: digest.highlights.length,
  };
  for (const locale of CORE_LOCALES) {
    const texts = textsIn(digest, locale);
    measured.ungroundedNumbers += texts.flatMap((text) =>
      ungroundedNumbers(text, allowed, sent),
    ).length;
    if (!languages.includes(locale)) continue;
    measured.words[locale] = {
      headline: words(digest.headline[locale] ?? ''),
      summary: words(digest.summary[locale] ?? ''),
    };
    const stated = texts.flatMap(numbersIn);
    measured.totalsStated[locale] = toState.filter((total) => stated.includes(total)).length;
  }
  return measured;
}

/**
 * Sends each period to the writer, one at a time. `refusedSoFar` reads the writer's
 * running count of numbers it refused, so a refusal can be told from another failure.
 */
export async function runDigest(
  cases: readonly DigestCase[],
  writer: DigestWriter,
  refusedSoFar: () => number = () => 0,
): Promise<DigestCaseResult[]> {
  const results: DigestCaseResult[] = [];
  for (const item of cases) {
    const started = performance.now();
    const refusedBefore = refusedSoFar();
    const result: Omit<DigestCaseResult, 'latencyMs' | 'refusedNumbers'> = {
      id: item.id,
      quiet: isQuietPeriod(item.request),
      outcome: 'no_answer',
    };
    try {
      const answer = summarizeDigestResponseSchema.safeParse(
        await writer.summarizeDigest(item.request),
      );
      if (answer.success) {
        Object.assign(result, measureDigest(item.request, answer.data), {
          outcome: 'written',
          digest: answer.data,
        });
      } else {
        result.failureDetail = 'outside the schema';
      }
    } catch (error) {
      // These errors carry a reason and never the text of the digest.
      result.failureDetail = error instanceof Error ? error.message.slice(0, 120) : 'unknown';
    }
    const refusedNumbers = refusedSoFar() - refusedBefore;
    if (refusedNumbers > 0) result.outcome = 'refused';
    results.push({
      ...result,
      refusedNumbers,
      latencyMs: Math.round(performance.now() - started),
    });
  }
  return results;
}

export interface DigestScores {
  cases: number;
  outcomes: Record<DigestOutcome, number>;
  /** Periods answered with fixed text, without a model. */
  quiet: number;
  /** Numbers the writer refused, over all cases. Each one cost a whole digest. */
  refusedNumbers: number;
  /** In answered digests. Anything above 0 is a fault in our own check. */
  ungroundedNumbers: number;
  unknownRefCodes: number;
  /** Of the answered digests: */
  inAllLanguages: number;
  headlineWithinLimit: number;
  summaryWithinLimit: number;
  /** Totals stated, over totals there were to state, summed over languages. */
  totals: { stated: number; toState: number };
  latencyMs: { p50: number | null; p95: number | null };
}

export function scoreDigest(results: readonly DigestCaseResult[]): DigestScores {
  const written = results.filter((result) => result.outcome === 'written');
  const count = (outcome: DigestOutcome) =>
    results.filter((result) => result.outcome === outcome).length;
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  const everyLanguage = (
    result: DigestCaseResult,
    within: (length: { headline: number; summary: number }) => boolean,
  ) => Object.values(result.words ?? {}).every(within);
  // Latency says something about the model only where a model was asked.
  const latencies = results.filter((result) => !result.quiet).map((result) => result.latencyMs);
  return {
    cases: results.length,
    outcomes: {
      written: count('written'),
      refused: count('refused'),
      no_answer: count('no_answer'),
    },
    quiet: results.filter((result) => result.quiet).length,
    refusedNumbers: sum(results.map((result) => result.refusedNumbers)),
    ungroundedNumbers: sum(written.map((result) => result.ungroundedNumbers ?? 0)),
    unknownRefCodes: sum(written.map((result) => result.unknownRefCodes ?? 0)),
    inAllLanguages: written.filter((result) => result.languages?.length === CORE_LOCALES.length)
      .length,
    headlineWithinLimit: written.filter((result) =>
      everyLanguage(result, (length) => length.headline <= HEADLINE_WORD_LIMIT),
    ).length,
    summaryWithinLimit: written.filter((result) =>
      everyLanguage(result, (length) => length.summary <= SUMMARY_WORD_LIMIT),
    ).length,
    totals: {
      stated: sum(written.flatMap((result) => Object.values(result.totalsStated ?? {}))),
      toState: sum(
        written.map((result) => (result.totalsToState ?? 0) * (result.languages?.length ?? 0)),
      ),
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
  };
}

export interface DigestResult {
  suite: 'digest';
  date: string;
  split: Split | 'all';
  includesTestSplit: boolean;
  target: { name: string; model: string | null; promptVersion: string };
  dataset: { file: string; sha256: string };
  scores: DigestScores;
  usage: Usage;
  modelCalls: number;
  cases: DigestCaseResult[];
}

const LANGUAGE_NAMES: Record<CoreLocale, string> = { en: 'English', ar: 'Arabic', fr: 'French' };

/** The readable summary written next to the JSON result, with every text in full. */
export function digestMarkdown(result: DigestResult): string {
  const { scores, target, dataset, usage } = result;
  const written = scores.outcomes.written;
  const of = (part: number, whole: number) => (whole === 0 ? 'none' : `${part} of ${whole}`);
  const seconds = (ms: number | null) => (ms === null ? 'n/a' : `${(ms / 1000).toFixed(1)} s`);
  return [
    `# Digest: ${target.name}, ${result.split} split, ${result.date}`,
    '',
    result.includesTestSplit
      ? '**This run scored the test split.** Do not use it to change prompts or thresholds.'
      : 'Tuning split: free to use while changing prompts.',
    '',
    `- Writer: ${target.name}; model: ${target.model ?? 'none'}; prompt: ${target.promptVersion}`,
    `- Dataset: ${dataset.file} (sha256 ${dataset.sha256.slice(0, 12)}): made-up periods, written by an AI assistant`,
    `- Periods: ${scores.cases}, of which quiet (fixed text, no model): ${scores.quiet}; model calls: ${result.modelCalls}`,
    `- Cost: $${usage.costUsd.toFixed(4)} (${usage.inputTokens} tokens in, ${usage.outputTokens} out)`,
    '',
    '## What the code can check',
    '',
    '| Measure | Result |',
    '| ------- | ------ |',
    `| Digests answered | ${of(written, scores.cases)} |`,
    `| Digests refused for a number that was not supplied | ${scores.outcomes.refused} (${scores.refusedNumbers} numbers) |`,
    `| No answer for another reason | ${scores.outcomes.no_answer} |`,
    `| Numbers not supplied, in answered digests (must be 0) | ${scores.ungroundedNumbers} |`,
    `| Reference codes not in the request, in answered digests (must be 0) | ${scores.unknownRefCodes} |`,
    `| Headline and summary in all three languages | ${of(scores.inAllLanguages, written)} |`,
    `| Headline within ${HEADLINE_WORD_LIMIT} words in every language | ${of(scores.headlineWithinLimit, written)} |`,
    `| Summary within ${SUMMARY_WORD_LIMIT} words in every language | ${of(scores.summaryWithinLimit, written)} |`,
    `| Totals above zero that the text states, over languages | ${of(scores.totals.stated, scores.totals.toState)} |`,
    `| Time to answer, where a model was asked | P50 ${seconds(scores.latencyMs.p50)}, P95 ${seconds(scores.latencyMs.p95)} |`,
    '',
    'What the code cannot check: that a figure is attached to the right thing ("30 resolved"',
    'written as "30 reported" passes, and a total counts as stated when its number appears',
    'anywhere in the text), that the three languages say the same, and that the Arabic and',
    'the French read naturally. Those need a reader. The texts follow.',
    '',
    '## The digests',
    ...result.cases.flatMap((item) => [
      '',
      `### ${item.id}`,
      '',
      ...(item.digest
        ? [
            ...(item.quiet ? ['Quiet period: fixed text, no model asked.', ''] : []),
            ...CORE_LOCALES.filter((locale) => item.languages?.includes(locale)).flatMap(
              (locale) => [
                `**${LANGUAGE_NAMES[locale]}** (${item.words?.[locale]?.headline} + ${item.words?.[locale]?.summary} words; totals stated: ${item.totalsStated?.[locale]} of ${item.totalsToState})`,
                '',
                `> **${item.digest?.headline[locale]}**`,
                '>',
                ...(item.digest?.summary[locale] ?? '').split('\n').map((line) => `> ${line}`),
                ...(item.digest?.highlights ?? [])
                  .filter((highlight) => highlight.text[locale])
                  .map(
                    (highlight) =>
                      `> - ${highlight.text[locale]}${highlight.refCodes.length > 0 ? ` [${highlight.refCodes.join(', ')}]` : ''}`,
                  ),
                '',
              ],
            ),
          ]
        : [
            `No digest: ${item.outcome === 'refused' ? `refused, ${item.refusedNumbers} number(s) not supplied` : (item.failureDetail ?? 'unknown')}.`,
          ]),
    ]),
    '',
  ].join('\n');
}
