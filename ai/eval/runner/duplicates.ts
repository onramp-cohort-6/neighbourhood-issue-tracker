import { createHash } from 'node:crypto';
import { ISSUE_CATEGORIES } from '@nit/shared';
import { z } from 'zod';
import { embeddingText } from '../../src/domain/embedding-text.js';
import type { Embedder } from '../../src/ports/embedder.js';
import { SPLITS, type Split } from './dataset.js';

/**
 * THE DUPLICATES SUITE: do two reports of one issue land close together?
 *
 * A case is a pair of reports, each as the service knows it after analysis (the
 * category, what the photos show, what the resident wrote), and a label: the same
 * physical issue, or two different ones. Both sides are embedded exactly as the
 * service embeds an issue, and the suite reports how well the similarity of the two
 * vectors tells the pairs apart.
 */
const sideSchema = z
  .object({
    category: z.enum(ISSUE_CATEGORIES),
    /** What the vision model wrote about the photos. English, as the prompt asks. */
    sceneDescription: z.string().trim().min(1).max(600),
    /** The resident's own words, or null. */
    description: z.string().nullable(),
  })
  .strict();

const caseSchema = z
  .object({
    id: z.string().min(1),
    split: z.enum(SPLITS),
    /** True: both reports are about one physical issue. */
    same: z.boolean(),
    a: sideSchema,
    b: sideSchema,
    /** What makes the pair easy or hard. */
    note: z.string().optional(),
    source: z.string().min(1),
  })
  .strict();

export type PairCase = z.infer<typeof caseSchema>;

export interface PairDataset {
  file: string;
  sha256: string;
  cases: PairCase[];
}

export function parsePairs(text: string, file: string): PairDataset {
  const cases: PairCase[] = [];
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
    if (ids.has(parsed.data.id)) {
      throw new Error(`${file}: the id "${parsed.data.id}" appears twice`);
    }
    ids.add(parsed.data.id);
    cases.push(parsed.data);
  });
  return { file, sha256: createHash('sha256').update(text).digest('hex'), cases };
}

/** 1 for the same direction, 0 for unrelated, -1 for opposite. */
export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error('vectors of different lengths cannot be compared');
  let dot = 0;
  let lengthA = 0;
  let lengthB = 0;
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index] ?? 0;
    const y = b[index] ?? 0;
    dot += x * y;
    lengthA += x * x;
    lengthB += y * y;
  }
  return lengthA === 0 || lengthB === 0 ? 0 : dot / Math.sqrt(lengthA * lengthB);
}

export interface PairResult {
  id: string;
  same: boolean;
  /** Undefined when a side could not be embedded. */
  similarity?: number;
  failureDetail?: string;
}

/** Embeds both sides of each pair, one call at a time, as the service would. */
export async function runPairs(
  cases: readonly PairCase[],
  embedder: Embedder,
  timeoutMs = 10_000,
): Promise<PairResult[]> {
  const embed = async (side: PairCase['a']) => {
    const text = embeddingText({
      category: side.category,
      sceneDescription: side.sceneDescription,
      residentText: side.description ?? '',
    });
    return (await embedder.embed(text, Date.now() + timeoutMs)).vector;
  };
  const results: PairResult[] = [];
  for (const item of cases) {
    try {
      const similarity = cosine(await embed(item.a), await embed(item.b));
      results.push({ id: item.id, same: item.same, similarity });
    } catch (error) {
      const failureDetail = error instanceof Error ? error.message.slice(0, 120) : 'unknown';
      results.push({ id: item.id, same: item.same, failureDetail });
    }
  }
  return results;
}

interface Scored {
  same: boolean;
  similarity: number;
}

/**
 * The chance that a "same" pair picked at random is more similar than a "different"
 * pair picked at random. 1: the similarity orders them perfectly. 0.5: it says
 * nothing. Null when one of the two kinds is missing.
 */
export function areaUnderCurve(pairs: readonly Scored[]): number | null {
  const same = pairs.filter((pair) => pair.same);
  const different = pairs.filter((pair) => !pair.same);
  if (same.length === 0 || different.length === 0) return null;
  let wins = 0;
  for (const one of same) {
    for (const other of different) {
      if (one.similarity > other.similarity) wins += 1;
      else if (one.similarity === other.similarity) wins += 0.5;
    }
  }
  return wins / (same.length * different.length);
}

export interface ThresholdResult {
  /** Pairs at or above this similarity are called "same". */
  threshold: number;
  calledSame: number;
  /** Of those called same, the share that are. */
  precision: number;
  /** Of the pairs that are the same, the share that were called so. */
  recall: number;
}

function at(pairs: readonly Scored[], threshold: number): ThresholdResult {
  const called = pairs.filter((pair) => pair.similarity >= threshold);
  const right = called.filter((pair) => pair.same).length;
  const same = pairs.filter((pair) => pair.same).length;
  return {
    threshold,
    calledSame: called.length,
    precision: called.length === 0 ? 1 : right / called.length,
    recall: same === 0 ? 0 : right / same,
  };
}

/**
 * The lowest similarity at which calling a pair "same" is right at least
 * `minPrecision` of the time, here and at every higher similarity: the candidate
 * for acting on a match without a person. Null when no threshold reaches it, or
 * when none of the "same" pairs would pass.
 */
export function thresholdForPrecision(
  pairs: readonly Scored[],
  minPrecision: number,
): ThresholdResult | null {
  const candidates = [...new Set(pairs.map((pair) => pair.similarity))].sort((a, b) => b - a);
  let best: ThresholdResult | null = null;
  for (const threshold of candidates) {
    const result = at(pairs, threshold);
    if (result.precision < minPrecision) break;
    best = result;
  }
  return best && best.recall > 0 ? best : null;
}

/**
 * The highest similarity that still keeps every "same" pair: the candidate for
 * shortlisting issues that a second check then looks at.
 */
export function thresholdForFullRecall(pairs: readonly Scored[]): ThresholdResult | null {
  const same = pairs.filter((pair) => pair.same).map((pair) => pair.similarity);
  return same.length === 0 ? null : at(pairs, Math.min(...same));
}

interface Spread {
  lowest: number;
  median: number;
  highest: number;
}

function spread(values: readonly number[]): Spread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] ?? 0)
      : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
  return { lowest: sorted[0] ?? 0, median, highest: sorted.at(-1) ?? 0 };
}

export const AUTOMATIC_PRECISION = 0.95;

export interface PairScores {
  pairs: number;
  /** Pairs with no similarity: a side could not be embedded. */
  failed: number;
  same: { pairs: number; similarity: Spread | null };
  different: { pairs: number; similarity: Spread | null };
  areaUnderCurve: number | null;
  /** Every "same" pair is more similar than every "different" pair. */
  cleanlySeparated: boolean;
  automatic: ThresholdResult | null;
  shortlist: ThresholdResult | null;
}

export function scorePairs(results: readonly PairResult[]): PairScores {
  const scored = results.filter(
    (result): result is PairResult & { similarity: number } => result.similarity !== undefined,
  );
  const of = (same: boolean) =>
    scored.filter((pair) => pair.same === same).map((pair) => pair.similarity);
  const same = spread(of(true));
  const different = spread(of(false));
  return {
    pairs: results.length,
    failed: results.length - scored.length,
    same: { pairs: of(true).length, similarity: same },
    different: { pairs: of(false).length, similarity: different },
    areaUnderCurve: areaUnderCurve(scored),
    cleanlySeparated: same !== null && different !== null && same.lowest > different.highest,
    automatic: thresholdForPrecision(scored, AUTOMATIC_PRECISION),
    shortlist: thresholdForFullRecall(scored),
  };
}

export interface PairsResult {
  suite: 'duplicates';
  date: string;
  split: Split | 'all';
  includesTestSplit: boolean;
  embedder: { name: string; model: string; dimensions: number };
  dataset: { file: string; sha256: string };
  scores: PairScores;
  costUsd: number;
  /** One text, as the provider answered it. Null for the baseline, which calls nothing. */
  latencyMs: { p50: number | null; p95: number | null } | null;
  cases: PairResult[];
}

const fixed = (value: number | undefined) => (value === undefined ? 'n/a' : value.toFixed(3));
const percent = (value: number) => `${(value * 100).toFixed(0)}%`;

function thresholdLine(result: ThresholdResult | null): string {
  if (!result) return 'none found';
  return `${fixed(result.threshold)}: ${result.calledSame} pairs called same, precision ${percent(result.precision)}, recall ${percent(result.recall)}`;
}

/** The readable summary written next to the JSON result. */
export function pairsMarkdown(result: PairsResult, cases: readonly PairCase[]): string {
  const { scores, embedder, dataset } = result;
  const notes = new Map(cases.map((item) => [item.id, item.note ?? '']));
  const spreadRow = (label: string, group: PairScores['same']) =>
    `| ${label} | ${group.pairs} | ${fixed(group.similarity?.lowest)} | ${fixed(group.similarity?.median)} | ${fixed(group.similarity?.highest)} |`;
  const ordered = [...result.cases].sort((a, b) => (b.similarity ?? -2) - (a.similarity ?? -2));
  return [
    `# Duplicates: ${embedder.name}, ${result.split} split, ${result.date}`,
    '',
    result.includesTestSplit
      ? '**This run scored the test split.** Do not use it to choose a model or a threshold.'
      : 'Tuning split: free to use while choosing a model and thresholds.',
    '',
    `- Embedding model: ${embedder.model}, ${embedder.dimensions} values per vector`,
    `- Dataset: ${dataset.file} (sha256 ${dataset.sha256.slice(0, 12)}): made-up pairs of reports, written by an AI assistant. No photo was involved.`,
    `- Pairs: ${scores.pairs}, of which not embedded: ${scores.failed}`,
    `- Cost: $${result.costUsd.toFixed(6)}`,
    ...(result.latencyMs
      ? [`- Time to embed one text: P50 ${result.latencyMs.p50} ms, P95 ${result.latencyMs.p95} ms`]
      : []),
    '',
    '## Cosine similarity',
    '',
    '| Pairs | Count | Lowest | Median | Highest |',
    '| ----- | ----- | ------ | ------ | ------- |',
    spreadRow('Same issue', scores.same),
    spreadRow('Different issues', scores.different),
    '',
    `- Area under the curve: ${scores.areaUnderCurve === null ? 'n/a' : scores.areaUnderCurve.toFixed(3)} (1 orders every pair correctly, 0.5 says nothing)`,
    `- Every "same" pair above every "different" pair: ${scores.cleanlySeparated ? 'yes' : 'no'}`,
    `- Lowest threshold with at least ${percent(AUTOMATIC_PRECISION)} precision (acting without a person): ${thresholdLine(scores.automatic)}`,
    `- Highest threshold that keeps every "same" pair (shortlisting for a second check): ${thresholdLine(scores.shortlist)}`,
    '',
    'With this few pairs a threshold is a starting value, not a measurement: one pair',
    'moves precision by several points.',
    '',
    '## Every pair, most similar first',
    '',
    '| Pair | Label | Similarity | What makes it easy or hard |',
    '| ---- | ----- | ---------- | -------------------------- |',
    ...ordered.map(
      (item) =>
        `| ${item.id} | ${item.same ? 'same' : 'different'} | ${item.similarity === undefined ? `not embedded (${item.failureDetail})` : fixed(item.similarity)} | ${notes.get(item.id) ?? ''} |`,
    ),
    '',
  ].join('\n');
}
