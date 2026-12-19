import { createHash } from 'node:crypto';
import {
  matchFieldRoleRequestSchema,
  matchFieldRoleResponseSchema,
  type MatchFieldRoleRequest,
} from '@nit/shared';
import { z } from 'zod';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import { SPLITS, type Split } from './dataset.js';
import { percentile } from './metrics.js';
import type { Usage } from './report.js';

type Team = MatchFieldRoleRequest['roles'][number];

/**
 * THE ROUTING SUITE: which team gets an issue?
 *
 * Two files. The teams of a few made-up municipalities (`routing-teams-v1.json`, a
 * set of teams per name) and the cases (`routing-v1.jsonl`), each naming its set, an
 * issue, and the team a person would expect, or null when none fits.
 */
const teamSetsSchema = z.record(z.string(), matchFieldRoleRequestSchema.shape.roles);

const caseSchema = z
  .object({
    id: z.string().min(1),
    split: z.enum(SPLITS),
    /** The name of a set in the teams file. */
    teams: z.string().min(1),
    issue: matchFieldRoleRequestSchema.shape.issue,
    /** The ID of the right team, or null when no team fits. */
    expected: z.string().min(1).nullable(),
    /** Other teams that would also be a reasonable destination. */
    alsoAcceptable: z.array(z.string().min(1)).optional(),
    /** Why this is the label. */
    note: z.string().optional(),
    source: z.string().min(1),
    labelledBy: z.string().optional(),
  })
  .strict();

export interface RoutingCase {
  id: string;
  split: Split;
  issue: MatchFieldRoleRequest['issue'];
  roles: Team[];
  expected: string | null;
  acceptable: (string | null)[];
  /** The teams' own category lists settle it (exactly one lists the category). */
  decidedByRule: boolean;
}

export interface RoutingDataset {
  file: string;
  /** Of the cases and the teams together: the dataset's version. */
  sha256: string;
  cases: RoutingCase[];
}

/** Reads the two files and refuses a case that names an unknown set or team. */
export function parseRoutingDataset(
  casesText: string,
  teamsText: string,
  file: string,
): RoutingDataset {
  const sets = teamSetsSchema.safeParse(JSON.parse(teamsText));
  if (!sets.success) throw new Error(`teams of ${file}:\n${z.prettifyError(sets.error)}`);

  const cases: RoutingCase[] = [];
  const ids = new Set<string>();
  casesText.split('\n').forEach((line, index) => {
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
    const item = parsed.data;

    if (ids.has(item.id)) throw new Error(`${file}: the id "${item.id}" appears twice`);
    ids.add(item.id);
    const roles = sets.data[item.teams];
    if (!roles) throw new Error(`${where}: unknown team set "${item.teams}"`);
    const acceptable = [item.expected, ...(item.alsoAcceptable ?? [])];
    for (const id of acceptable) {
      if (id !== null && !roles.some((role) => role.id === id)) {
        throw new Error(`${where}: the team "${id}" is not in the set "${item.teams}"`);
      }
    }
    const listing = roles.filter((role) => role.categories.includes(item.issue.category));
    cases.push({
      id: item.id,
      split: item.split,
      issue: item.issue,
      roles,
      expected: item.expected,
      acceptable,
      decidedByRule: listing.length === 1,
    });
  });

  const sha256 = createHash('sha256').update(casesText).update('\n').update(teamsText);
  return { file, sha256: sha256.digest('hex'), cases };
}

/**
 *   right        an acceptable team, or no team when none fits
 *   wrong_team   a team, but not an acceptable one
 *   missed       no team, although one fits: staff assign it by hand
 *   invented     a team, although none fits
 *   not_offered  an ID that was not in the request (the backend would ignore it)
 *   no_answer    the engine threw, or answered outside the contract
 */
export type RoutingOutcome =
  'right' | 'wrong_team' | 'missed' | 'invented' | 'not_offered' | 'no_answer';

export interface RoutingCaseResult {
  id: string;
  decidedByRule: boolean;
  expected: string | null;
  /** Undefined when there was no usable answer. */
  predicted?: string | null;
  outcome: RoutingOutcome;
  failureDetail?: string;
  latencyMs: number;
}

function judge(item: RoutingCase, predicted: string | null): RoutingOutcome {
  if (item.acceptable.includes(predicted)) return 'right';
  if (predicted === null) return 'missed';
  if (!item.roles.some((role) => role.id === predicted)) return 'not_offered';
  return item.expected === null ? 'invented' : 'wrong_team';
}

/** Sends each case to the engine, one at a time, and judges what it answered. */
export async function runRouting(
  cases: readonly RoutingCase[],
  engine: CivicEngine,
): Promise<RoutingCaseResult[]> {
  const results: RoutingCaseResult[] = [];
  for (const item of cases) {
    const started = performance.now();
    const result: Omit<RoutingCaseResult, 'latencyMs'> = {
      id: item.id,
      decidedByRule: item.decidedByRule,
      expected: item.expected,
      outcome: 'no_answer',
    };
    try {
      const answer = matchFieldRoleResponseSchema.safeParse(
        await engine.matchFieldRole({ issue: item.issue, roles: item.roles }),
      );
      if (answer.success) {
        result.predicted = answer.data.fieldRoleId;
        result.outcome = judge(item, answer.data.fieldRoleId);
      } else {
        result.failureDetail = 'outside the contract';
      }
    } catch (error) {
      // Engine errors carry a reason code and never the content of a report.
      result.failureDetail = error instanceof Error ? error.message.slice(0, 120) : 'unknown';
    }
    results.push({ ...result, latencyMs: Math.round(performance.now() - started) });
  }
  return results;
}

export interface RoutingScores {
  cases: number;
  right: number;
  /** Share of all cases answered right. */
  accuracy: number;
  outcomes: Record<RoutingOutcome, number>;
  /** Cases the teams' own category lists settle. Any engine should get these right. */
  decidedByRule: { cases: number; right: number };
  /** Cases that need a judgement: several teams list the category, or none does. */
  needingJudgement: { cases: number; right: number; accuracy: number };
  latencyMs: { p50: number | null; p95: number | null };
}

const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);
const OUTCOMES: RoutingOutcome[] = [
  'right',
  'wrong_team',
  'missed',
  'invented',
  'not_offered',
  'no_answer',
];

export function scoreRouting(results: readonly RoutingCaseResult[]): RoutingScores {
  const right = (list: readonly RoutingCaseResult[]) =>
    list.filter((result) => result.outcome === 'right').length;
  const byRule = results.filter((result) => result.decidedByRule);
  const judged = results.filter((result) => !result.decidedByRule);
  const latencies = results.map((result) => result.latencyMs);
  return {
    cases: results.length,
    right: right(results),
    accuracy: share(right(results), results.length),
    outcomes: Object.fromEntries(
      OUTCOMES.map((outcome) => [
        outcome,
        results.filter((result) => result.outcome === outcome).length,
      ]),
    ) as Record<RoutingOutcome, number>,
    decidedByRule: { cases: byRule.length, right: right(byRule) },
    needingJudgement: {
      cases: judged.length,
      right: right(judged),
      accuracy: share(right(judged), judged.length),
    },
    latencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95) },
  };
}

export interface RoutingResult {
  suite: 'routing';
  date: string;
  split: Split | 'all';
  includesTestSplit: boolean;
  target: { name: string; model: string | null; promptVersion: string };
  dataset: { file: string; sha256: string };
  scores: RoutingScores;
  usage: Usage;
  /** How many times a model was actually asked. */
  modelCalls: number;
  cases: RoutingCaseResult[];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const ofTotal = (part: number, whole: number) =>
  whole === 0 ? 'none' : `${part} of ${whole} (${percent(part / whole)})`;

/** The readable summary written next to the JSON result. */
export function routingMarkdown(result: RoutingResult): string {
  const { scores, target, dataset, usage } = result;
  const wrong = result.cases.filter((item) => item.outcome !== 'right');
  return [
    `# Routing: ${target.name}, ${result.split} split, ${result.date}`,
    '',
    result.includesTestSplit
      ? '**This run scored the test split.** Do not use it to change prompts or thresholds.'
      : 'Tuning split: free to use while changing prompts.',
    '',
    `- Engine: ${target.name}; model: ${target.model ?? 'none'}; prompt: ${target.promptVersion}`,
    `- Dataset: ${dataset.file} (sha256 ${dataset.sha256.slice(0, 12)})`,
    `- Cases: ${scores.cases}; model calls: ${result.modelCalls}`,
    '',
    '## Quality',
    '',
    '| Measure | Result |',
    '| ------- | ------ |',
    `| Right team, all cases | ${ofTotal(scores.right, scores.cases)} |`,
    `| Right team, cases needing a judgement | ${ofTotal(scores.needingJudgement.right, scores.needingJudgement.cases)} |`,
    `| Right team, cases the category lists settle | ${ofTotal(scores.decidedByRule.right, scores.decidedByRule.cases)} |`,
    `| Wrong team | ${scores.outcomes.wrong_team} |`,
    `| No team although one fits | ${scores.outcomes.missed} |`,
    `| A team although none fits | ${scores.outcomes.invented} |`,
    `| An ID that was not offered | ${scores.outcomes.not_offered} |`,
    `| No usable answer | ${scores.outcomes.no_answer} |`,
    '',
    '## Cases not answered right',
    '',
    ...(wrong.length === 0
      ? ['None.']
      : wrong.map(
          (item) =>
            `- ${item.id}: ${item.outcome}; expected ${item.expected ?? 'no team'}, got ${
              item.predicted === undefined
                ? `nothing (${item.failureDetail ?? 'unknown'})`
                : (item.predicted ?? 'no team')
            }`,
        )),
    '',
    '## Speed and cost',
    '',
    `- Latency: P50 ${scores.latencyMs.p50 ?? '-'} ms, P95 ${scores.latencyMs.p95 ?? '-'} ms`,
    `- Tokens: ${usage.inputTokens} in, ${usage.outputTokens} out`,
    `- Cost: $${usage.costUsd.toFixed(4)} in total, $${(result.modelCalls === 0 ? 0 : usage.costUsd / result.modelCalls).toFixed(5)} per model call`,
    '',
  ].join('\n');
}
