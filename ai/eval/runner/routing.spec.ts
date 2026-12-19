import { describe, expect, it } from 'vitest';
import type { CivicEngine } from '../../src/ports/civic-engine.js';
import { parseRoutingDataset, runRouting, scoreRouting, type RoutingCase } from './routing.js';

const TEAMS = JSON.stringify({
  demo: [
    { id: 'roads', name: { en: 'Roads' }, description: { en: 'Roads' }, categories: ['pothole'] },
    {
      id: 'crew',
      name: { en: 'Crew' },
      description: { en: 'Emergencies' },
      categories: ['pothole', 'garbage'],
    },
  ],
});

function line(change: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'c1',
    split: 'tune',
    teams: 'demo',
    issue: { category: 'pothole', title: { en: 'Hole' }, description: null },
    expected: 'roads',
    source: 'spec',
    ...change,
  });
}

const parse = (...lines: string[]) => parseRoutingDataset(lines.join('\n'), TEAMS, 'spec.jsonl');

/** An engine that answers the routing calls with the given IDs, in order. */
function answering(...answers: (string | null | Error)[]): CivicEngine {
  const queue = [...answers];
  return {
    analyzeReport: () => Promise.reject(new Error('not used')),
    translate: () => Promise.reject(new Error('not used')),
    matchFieldRole: async () => {
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return { fieldRoleId: next ?? null };
    },
  };
}

describe('reading the routing dataset', () => {
  it('gives each case its teams and says whether the category lists settle it', () => {
    const garbage = { category: 'garbage', title: { en: 'Bins' }, description: null };
    const { cases, sha256 } = parse(line(), line({ id: 'c2', issue: garbage, expected: 'crew' }));
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(cases.map((item) => [item.id, item.roles.length, item.decidedByRule])).toEqual([
      ['c1', 2, false], // two teams list potholes
      ['c2', 2, true], // only the crew lists garbage
    ]);
  });

  it.each([
    ['a team set that does not exist', line({ teams: 'nowhere' }), /unknown team set "nowhere"/],
    ['an expected team outside the set', line({ expected: 'parks' }), /"parks" is not in the set/],
    [
      'an acceptable team outside the set',
      line({ alsoAcceptable: ['parks'] }),
      /"parks" is not in the set/,
    ],
    ['a field it does not know', line({ expcted: 'roads' }), /line 1/],
    ['a line that is not JSON', '{nope', /line 1: not valid JSON/],
  ])('refuses %s', (_case, text, message) => {
    expect(() => parse(text)).toThrow(message);
  });

  it('refuses the same id twice', () => {
    expect(() => parse(line(), line())).toThrow(/"c1" appears twice/);
  });
});

describe('judging answers', () => {
  const [pothole] = parse(line()).cases as [RoutingCase];
  const [either] = parse(line({ alsoAcceptable: ['crew'] })).cases as [RoutingCase];
  const [nobody] = parse(line({ expected: null })).cases as [RoutingCase];

  it.each([
    ['the expected team', pothole, 'roads', 'right'],
    ['another team', pothole, 'crew', 'wrong_team'],
    ['another team that is also acceptable', either, 'crew', 'right'],
    ['no team although one fits', pothole, null, 'missed'],
    ['no team when none fits', nobody, null, 'right'],
    ['a team when none fits', nobody, 'crew', 'invented'],
    ['an ID that was not offered', pothole, 'parks', 'not_offered'],
    ['an error', pothole, new Error('timeout'), 'no_answer'],
  ])('%s is %s', async (_case, item, answer, outcome) => {
    const [result] = await runRouting([item], answering(answer as string | null | Error));
    expect(result?.outcome).toBe(outcome);
  });

  it('keeps why there was no answer, and no predicted team', async () => {
    const [result] = await runRouting([pothole], answering(new Error('timeout: too slow')));
    expect(result).toMatchObject({ outcome: 'no_answer', failureDetail: 'timeout: too slow' });
    expect(result).not.toHaveProperty('predicted');
  });
});

describe('scores', () => {
  it('counts the cases that needed a judgement apart from those the lists settle', async () => {
    const garbage = { category: 'garbage', title: { en: 'Bins' }, description: null };
    const { cases } = parse(
      line({ id: 'a' }), // judgement, answered right
      line({ id: 'b' }), // judgement, wrong team
      line({ id: 'c' }), // judgement, missed
      line({ id: 'd', issue: garbage, expected: 'crew' }), // settled by the lists, right
    );
    const scores = scoreRouting(await runRouting(cases, answering('roads', 'crew', null, 'crew')));
    expect(scores).toMatchObject({
      cases: 4,
      right: 2,
      accuracy: 0.5,
      outcomes: { right: 2, wrong_team: 1, missed: 1, invented: 0, not_offered: 0, no_answer: 0 },
      decidedByRule: { cases: 1, right: 1 },
      needingJudgement: { cases: 3, right: 1 },
    });
    expect(scores.needingJudgement.accuracy).toBeCloseTo(1 / 3);
  });

  it('scores an empty run as zero, not as a division by zero', () => {
    expect(scoreRouting([])).toMatchObject({ cases: 0, accuracy: 0, latencyMs: { p50: null } });
  });
});
