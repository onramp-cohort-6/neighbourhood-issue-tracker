import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type {
  SummarizeDigestRequest,
  SummarizeDigestResponse,
} from '../../src/contract/summarize-digest.js';
import { templateDigest } from '../../src/domain/digest-figures.js';
import type { DigestWriter } from '../../src/ports/digest-writer.js';
import {
  measureDigest,
  parseDigestDataset,
  runDigest,
  scoreDigest,
  type DigestCase,
} from './digest.js';

const request: SummarizeDigestRequest = {
  municipalityId: 'mun_eval',
  period: { from: '2026-12-14', to: '2026-12-20' },
  totals: { reported: 42, resolved: 30, open: 57, overdue: 0 },
  previous: null,
  medianHoursToResolve: null,
  byCategory: [],
  overdueIssues: [
    {
      refCode: '7K3Q-9XPA',
      category: 'pothole',
      severity: 'high',
      title: { en: 'Deep pothole' },
      daysOpen: 19,
    },
  ],
  hotspots: [],
};
const item: DigestCase = { id: 'week', split: 'tune', request, source: 'made up' };
const line = (value: object) => JSON.stringify(value);

const digest: SummarizeDigestResponse = {
  headline: { en: 'A busy week', ar: 'أسبوع حافل', fr: 'Une semaine chargée' },
  summary: {
    en: 'Residents sent 42 reports and 30 were resolved. 57 are open.',
    ar: 'أرسل السكان ٤٢ بلاغاً.',
    fr: 'Les habitants ont envoyé 42 signalements, 30 résolus.',
  },
  highlights: [{ text: { en: 'A pothole has waited 19 days.' }, refCodes: ['7K3Q-9XPA'] }],
};

describe('parseDigestDataset', () => {
  it('reads one period per line and skips empty lines', () => {
    const dataset = parseDigestDataset(`${line(item)}\n\n${line({ ...item, id: 'b' })}\n`, 'x');
    expect(dataset.cases.map((entry) => entry.id)).toEqual(['week', 'b']);
    expect(dataset.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses a request the endpoint itself would refuse, and gives the line', () => {
    const bad = { ...item, request: { ...request, totals: { ...request.totals, open: -1 } } };
    expect(() => parseDigestDataset(`${line(item)}\n${line(bad)}`, 'weeks.jsonl')).toThrow(
      /weeks\.jsonl, line 2/,
    );
  });

  it('refuses the same id twice', () => {
    expect(() => parseDigestDataset(`${line(item)}\n${line(item)}`, 'x')).toThrow(/appears twice/);
  });

  it('accepts the dataset in the repository: ten periods, five in each split', async () => {
    const file = new URL('../datasets/digest-weeks-v1.jsonl', import.meta.url);
    const { cases } = parseDigestDataset(await readFile(file, 'utf8'), 'digest-weeks-v1.jsonl');
    expect(cases).toHaveLength(10);
    expect(cases.filter((entry) => entry.split === 'test')).toHaveLength(5);
  });
});

describe('measureDigest', () => {
  it('counts words, languages and the totals each language states', () => {
    const measured = measureDigest(request, digest);
    expect(measured.languages).toEqual(['en', 'ar', 'fr']);
    expect(measured.words.en).toEqual({ headline: 3, summary: 11 });
    // Three totals are above zero. English states all, French two, Arabic one (in its own digits).
    expect(measured.totalsToState).toBe(3);
    expect(measured.totalsStated).toEqual({ en: 3, ar: 1, fr: 2 });
    expect(measured.ungroundedNumbers).toBe(0);
    expect(measured.unknownRefCodes).toBe(0);
    expect(measured.highlights).toBe(1);
  });

  it('counts a number that was not supplied, in any language and in a highlight', () => {
    const invented = {
      ...digest,
      summary: { ...digest.summary, ar: 'أرسل السكان ٤٣ بلاغاً.' },
      highlights: [{ text: { en: 'A pothole has waited 21 days.' }, refCodes: [] }],
    };
    expect(measureDigest(request, invented).ungroundedNumbers).toBe(2);
  });

  it('counts a reference code that was not in the request', () => {
    const stray = {
      ...digest,
      highlights: [{ text: { en: 'Two issues wait.' }, refCodes: ['7K3Q-9XPA', '2B4D-6F8H'] }],
    };
    expect(measureDigest(request, stray).unknownRefCodes).toBe(1);
  });

  it('does not count a language that has a headline but no summary', () => {
    const partial = { ...digest, summary: { en: digest.summary.en } };
    expect(measureDigest(request, partial).languages).toEqual(['en']);
  });
});

describe('runDigest and scoreDigest', () => {
  const writer = (answer: () => SummarizeDigestResponse): DigestWriter => ({
    summarizeDigest: async () => answer(),
  });

  it('scores a writer that answers', async () => {
    const results = await runDigest(
      [item],
      writer(() => digest),
    );
    expect(results[0]).toMatchObject({ id: 'week', outcome: 'written', quiet: false, digest });
    expect(scoreDigest(results)).toMatchObject({
      cases: 1,
      outcomes: { written: 1, refused: 0, no_answer: 0 },
      inAllLanguages: 1,
      headlineWithinLimit: 1,
      summaryWithinLimit: 1,
      totals: { stated: 6, toState: 9 },
      ungroundedNumbers: 0,
    });
  });

  it('tells a digest refused for its numbers from any other failure', async () => {
    let refused = 0;
    const refusing: DigestWriter = {
      summarizeDigest: async () => {
        refused += 2;
        throw new Error('the digest contains a number that was not supplied');
      },
    };
    const failing: DigestWriter = {
      summarizeDigest: async () => {
        throw new Error('unavailable');
      },
    };
    const [first] = await runDigest([item], refusing, () => refused);
    const [second] = await runDigest([item], failing, () => refused);
    expect(first).toMatchObject({ outcome: 'refused', refusedNumbers: 2 });
    expect(second).toMatchObject({
      outcome: 'no_answer',
      refusedNumbers: 0,
      failureDetail: 'unavailable',
    });
    expect(scoreDigest([first!, second!])).toMatchObject({
      outcomes: { written: 0, refused: 1, no_answer: 1 },
      refusedNumbers: 2,
    });
  });

  it('counts an answer outside the schema as no answer', async () => {
    const empty = { ...digest, headline: {} };
    const [result] = await runDigest(
      [item],
      writer(() => empty),
    );
    expect(result).toMatchObject({ outcome: 'no_answer', failureDetail: 'outside the schema' });
  });

  it('flags a headline or a summary over the limit, in any language', async () => {
    const long = {
      ...digest,
      headline: { ...digest.headline, fr: Array(13).fill('mot').join(' ') },
      summary: { ...digest.summary, ar: Array(121).fill('كلمة').join(' ') },
    };
    const scores = scoreDigest(
      await runDigest(
        [item],
        writer(() => long),
      ),
    );
    expect(scores).toMatchObject({ headlineWithinLimit: 0, summaryWithinLimit: 0 });
  });

  it('marks a quiet period and leaves it out of the latency', async () => {
    const quiet: DigestCase = {
      ...item,
      request: {
        ...request,
        totals: { reported: 0, resolved: 0, open: 0, overdue: 0 },
        overdueIssues: [],
      },
    };
    const results = await runDigest(
      [quiet],
      writer(() => templateDigest(quiet.request)),
    );
    expect(results[0]).toMatchObject({ quiet: true, outcome: 'written', totalsToState: 0 });
    expect(scoreDigest(results)).toMatchObject({ quiet: 1, latencyMs: { p50: null, p95: null } });
  });
});
