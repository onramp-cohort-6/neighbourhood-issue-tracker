import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyMediaSignature } from '@nit/db';
import { runWithLogContext } from '@nit/logging';
import { AI_CONTRACT_VERSION } from '@nit/shared';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/config/env.js';
import { HttpCivicAI } from '../src/ai/http-civic-ai.js';

const SECRET = 'test-media-secret-that-is-long-enough-123';

/** A port nothing listens on. Not a fixed low port: `fetch` refuses some of those itself. */
async function closedPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/** A stand-in AI service: answers whatever the current test sets. */
describe('HttpCivicAI against a stand-in AI service', () => {
  let server: Server;
  let ai: HttpCivicAI;
  let answer: { status: number; body: unknown } = { status: 200, body: {} };
  let last: { path: string; headers: IncomingMessage['headers']; body: any } | undefined;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        last = { path: req.url ?? '', headers: req.headers, body: JSON.parse(raw || 'null') };
        res.writeHead(answer.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    ai = new HttpCivicAI({
      CIVIC_AI_URL: `http://127.0.0.1:${port}/v1`,
      CIVIC_AI_TOKEN: 'ai-test-token',
      MEDIA_URL_SECRET: SECRET,
      PUBLIC_API_URL: 'https://api.example.test',
    } as Env);
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => {
    last = undefined;
  });

  const report = {
    reportId: 'rep_01',
    municipalityId: 'mun_demo',
    description: 'حفرة كبيرة',
    locale: 'ar',
    photoPaths: ['reports/2026/12/a.jpg'],
    location: { lat: 33.9, lng: 35.6 },
  };

  it('sends the report with signed absolute photo links, and returns the analysis', async () => {
    answer = {
      status: 200,
      body: {
        valid: true,
        category: 'pothole',
        severity: 'high',
        title: { en: 'Large pothole', ar: 'حفرة كبيرة' },
        description: { ar: 'حفرة كبيرة', en: 'Big hole' },
        confidence: 0.91,
      },
    };
    const result = await ai.analyzeReport(report);

    expect(result).toMatchObject({
      ok: true,
      category: 'pothole',
      severity: 'high',
      confidence: 0.91,
    });
    expect(last?.path).toBe('/v1/analyze-report');
    expect(last?.headers.authorization).toBe('Bearer ai-test-token');
    expect(last?.headers['x-contract-version']).toBe(AI_CONTRACT_VERSION);
    const url = new URL(last?.body.photoUrls[0]);
    expect(url.origin).toBe('https://api.example.test');
    expect(url.pathname).toBe('/v1/media/reports/2026/12/a.jpg');
    expect(
      verifyMediaSignature(
        SECRET,
        'reports/2026/12/a.jpg',
        url.searchParams.get('exp'),
        url.searchParams.get('sig'),
      ),
    ).toBe(true);
    expect(last?.body).toMatchObject({
      reportId: 'rep_01',
      locale: 'ar',
      description: 'حفرة كبيرة',
    });
  });

  it("sends the ID on the job's log lines as X-Request-Id, so both logs can be joined", async () => {
    answer = { status: 500, body: {} };

    await runWithLogContext({ requestId: 'req_abc', jobId: '7' }, () => ai.analyzeReport(report));
    expect(last?.headers['x-request-id']).toBe('req_abc');

    // A job no request queued (a sweep): its own ID, which its log lines carry too.
    await runWithLogContext({ jobId: '7' }, () => ai.analyzeReport(report));
    expect(last?.headers['x-request-id']).toBe('7');

    await ai.analyzeReport(report);
    expect(last?.headers['x-request-id']).toBeUndefined();
  });

  it('returns the vector of the analysis with its model, and none when the AI sends none', async () => {
    const body = {
      valid: true,
      category: 'pothole',
      severity: 'high',
      title: { en: 'Large pothole' },
      description: null,
      confidence: 0.91,
    };
    const vector = Array.from({ length: 8 }, (_, index) => index / 10);
    answer = {
      status: 200,
      body: { ...body, embedding: { model: 'embed-test', dimensions: 8, vector } },
    };
    expect(await ai.analyzeReport(report)).toMatchObject({
      ok: true,
      embedding: { model: 'embed-test', vector },
    });

    answer = { status: 200, body };
    const without = await ai.analyzeReport(report);
    expect(without).toMatchObject({ ok: true, category: 'pothole' });
    expect(without).not.toHaveProperty('embedding');

    // A vector that is not as long as it says is dropped; the analysis is kept.
    answer = {
      status: 200,
      body: { ...body, embedding: { model: 'embed-test', dimensions: 9, vector } },
    };
    const malformed = await ai.analyzeReport(report);
    expect(malformed).toMatchObject({ ok: true, category: 'pothole' });
    expect(malformed).not.toHaveProperty('embedding');
  });

  it('asks whether a report is an open issue, and trusts only an answer about a candidate', async () => {
    const candidate = {
      issueId: 'iss_1',
      category: 'pothole' as const,
      title: { en: 'Pothole' },
      photoPaths: ['reports/a.jpg', 'reports/b.jpg', 'reports/c.jpg', 'reports/d.jpg'],
      distanceMeters: 12,
      ageHours: 5,
      similarity: 0.87,
    };
    const ask = () =>
      ai.matchDuplicate(
        { category: 'pothole', title: { en: 'Hole' }, photoPaths: ['reports/new.jpg'] },
        [candidate, { ...candidate, issueId: 'iss_no_photo', photoPaths: [] }],
      );

    answer = { status: 200, body: { verdict: 'same', issueId: 'iss_1', confidence: 0.9 } };
    expect(await ask()).toEqual({ verdict: 'same', issueId: 'iss_1', confidence: 0.9 });
    expect(last?.path).toBe('/v1/match-duplicate');
    // Three photo links at most, no candidate without photos, and the similarity it was given.
    expect(last?.body.candidates).toHaveLength(1);
    expect(last?.body.candidates[0]).toMatchObject({ issueId: 'iss_1', similarity: 0.87 });
    expect(last?.body.candidates[0].photoUrls).toHaveLength(3);
    expect(last?.body.report.photoUrls[0]).toContain('/v1/media/reports/new.jpg?');

    answer = { status: 200, body: { verdict: 'same', issueId: 'iss_other', confidence: 0.9 } };
    expect(await ask()).toBeNull();
    answer = { status: 200, body: { verdict: 'different', issueId: 'iss_1', confidence: 0.9 } };
    expect(await ask()).toBeNull();
    answer = { status: 404, body: {} };
    expect(await ask()).toBeNull();

    // An issue without a vector: null, as the contract says.
    answer = { status: 200, body: { verdict: 'different', issueId: null, confidence: 0.9 } };
    await ai.matchDuplicate(
      { category: 'pothole', title: { en: 'Hole' }, photoPaths: ['reports/new.jpg'] },
      [{ ...candidate, similarity: null }],
    );
    expect(last?.body.candidates[0].similarity).toBeNull();

    // Nothing to compare: the service is not asked.
    last = undefined;
    expect(
      await ai.matchDuplicate({ category: 'pothole', title: { en: 'Hole' }, photoPaths: [] }, [
        candidate,
      ]),
    ).toBeNull();
    expect(last).toBeUndefined();
  });

  it('builds photo links on CIVIC_AI_PHOTO_BASE_URL when the AI service reaches the API inside the network', async () => {
    const { port } = server.address() as AddressInfo;
    const internal = new HttpCivicAI({
      CIVIC_AI_URL: `http://127.0.0.1:${port}/v1`,
      CIVIC_AI_TOKEN: 'ai-test-token',
      MEDIA_URL_SECRET: SECRET,
      PUBLIC_API_URL: 'https://api.example.test',
      CIVIC_AI_PHOTO_BASE_URL: 'http://api:3000',
    } as Env);
    answer = { status: 500, body: {} };
    await internal.analyzeReport(report);
    const url = new URL(last?.body.photoUrls[0]);
    expect(url.origin).toBe('http://api:3000');
    expect(url.pathname).toBe('/v1/media/reports/2026/12/a.jpg');
  });

  it('treats an error status or an answer outside the contract as a failure, never throws', async () => {
    answer = { status: 503, body: { error: 'busy' } };
    expect(await ai.analyzeReport(report)).toEqual({
      ok: false,
      reason: 'status 503',
      mayPass: true,
    });

    answer = { status: 200, body: { valid: true, category: 'volcano', severity: 'high' } };
    expect(await ai.analyzeReport(report)).toMatchObject({ ok: false });

    answer = { status: 200, body: { fieldRoleId: 42 } };
    expect(
      await ai.matchFieldRole({ category: 'pothole', title: { en: 'x' }, description: null }, [
        {
          id: 'rol_1',
          name: { en: 'Roads' },
          description: { en: 'Roads' },
          categories: ['pothole'],
        },
      ]),
    ).toEqual({ fieldRoleId: null });
  });

  it('passes on what produced an answer: for a team, a duplicate and the opinion on a fix', async () => {
    const meta = { model: 'vendor/model', promptVersion: 'task.v1', latencyMs: 40 };
    const role = {
      id: 'rol_1',
      name: { en: 'Roads' },
      description: { en: 'Roads' },
      categories: ['pothole' as const],
    };
    const issue = { category: 'pothole' as const, title: { en: 'x' }, description: null };

    answer = { status: 200, body: { fieldRoleId: 'rol_1', meta } };
    expect(await ai.matchFieldRole(issue, [role])).toEqual({ fieldRoleId: 'rol_1', meta });
    // A service that does not say: the answer alone. A malformed note is dropped.
    answer = { status: 200, body: { fieldRoleId: 'rol_1', meta: { model: 7 } } };
    expect(await ai.matchFieldRole(issue, [role])).toEqual({ fieldRoleId: 'rol_1' });

    answer = { status: 200, body: { verdict: 'same', issueId: 'iss_1', confidence: 0.9, meta } };
    expect(
      await ai.matchDuplicate(
        { category: 'pothole', title: { en: 'Hole' }, photoPaths: ['reports/new.jpg'] },
        [
          {
            issueId: 'iss_1',
            category: 'pothole',
            title: { en: 'Pothole' },
            photoPaths: ['reports/a.jpg'],
            distanceMeters: 12,
            ageHours: 5,
            similarity: null,
          },
        ],
      ),
    ).toEqual({ verdict: 'same', issueId: 'iss_1', confidence: 0.9, meta });

    answer = { status: 200, body: { verdict: 'resolved', confidence: 0.8, meta } };
    expect(
      await ai.verifyResolution({
        category: 'pothole',
        title: { en: 'Pothole' },
        beforePhotoPaths: ['reports/a.jpg'],
        afterPhotoPaths: ['resolutions/a.jpg'],
      }),
    ).toEqual({ verdict: 'resolved', confidence: 0.8, meta });
  });

  it('tells a fix the AI was too busy to look at from one it will never look at', async () => {
    const fix = {
      category: 'pothole',
      title: { en: 'Pothole' },
      beforePhotoPaths: ['reports/a.jpg'],
      afterPhotoPaths: ['resolutions/a.jpg'],
    } as const;
    // Busy: asking again later may work.
    answer = { status: 503, body: { error: 'busy' } };
    expect(await ai.verifyResolution(fix)).toEqual({ busy: 'status 503' });
    // Refused: the same question gets the same refusal.
    answer = { status: 422, body: { error: 'no' } };
    expect(await ai.verifyResolution(fix)).toBeNull();
  });

  it('does not call the service when there is no team to choose from', async () => {
    expect(
      await ai.matchFieldRole({ category: 'pothole', title: { en: 'x' }, description: null }, []),
    ).toEqual({ fieldRoleId: null });
    expect(last).toBeUndefined();
  });

  it('matches a field role', async () => {
    answer = { status: 200, body: { fieldRoleId: 'rol_1' } };
    const roleId = await ai.matchFieldRole(
      { category: 'pothole', title: { en: 'x' }, description: null },
      [
        {
          id: 'rol_1',
          name: { en: 'Roads' },
          description: { en: 'Roads' },
          categories: ['pothole'],
        },
      ],
    );
    expect(roleId).toEqual({ fieldRoleId: 'rol_1' });
    expect(last?.path).toBe('/v1/match-field-role');
  });

  it('asks for a digest in words, and has none when the service does not offer it', async () => {
    const figures = {
      municipalityId: 'mun_demo',
      period: { from: '2026-12-21', to: '2026-12-27' },
      totals: { reported: 3, resolved: 1, open: 4, overdue: 0 },
      previous: null,
      medianHoursToResolve: 12,
      byCategory: [{ category: 'pothole' as const, reported: 3, resolved: 1 }],
      overdueIssues: [],
      hotspots: [],
    };
    const body = { headline: { en: 'Busy' }, summary: { en: 'Three new.' }, highlights: [] };
    answer = { status: 200, body };
    expect(await ai.summarizeDigest(figures)).toEqual(body);
    expect(last).toMatchObject({ path: '/v1/summarize-digest', body: figures });
    for (const status of [404, 500]) {
      answer = { status, body: {} };
      expect(await ai.summarizeDigest(figures)).toBeNull();
    }
  });

  it('keeps only the languages asked for', async () => {
    answer = { status: 200, body: { translations: { fr: 'Nid-de-poule', de: 'Schlagloch' } } };
    expect(await ai.translate({ text: 'Pothole', from: 'en', to: ['fr', 'ar'] })).toEqual({
      fr: 'Nid-de-poule',
    });

    answer = { status: 500, body: {} };
    expect(await ai.translate({ text: 'Pothole', from: 'en', to: ['fr'] })).toEqual({});
  });

  it('gives up on an unreachable service', async () => {
    const offline = new HttpCivicAI({
      CIVIC_AI_URL: 'http://127.0.0.1:9/',
      CIVIC_AI_TOKEN: 't',
      MEDIA_URL_SECRET: SECRET,
      PUBLIC_API_URL: 'https://api.example.test',
    } as Env);
    expect(await offline.analyzeReport(report)).toMatchObject({ ok: false });
  });

  describe('whether a failure may pass, so the report is worth another try', () => {
    it.each([429, 502, 503, 504])('a %i may pass', async (status) => {
      answer = { status, body: { error: { code: 'BUSY' } } };
      expect(await ai.analyzeReport(report)).toEqual({
        ok: false,
        reason: `status ${status} BUSY`,
        mayPass: true,
      });
    });

    it.each([400, 401, 422, 500])('a %i will not', async (status) => {
      answer = { status, body: { error: { code: 'NO' } } };
      expect(await ai.analyzeReport(report)).toEqual({
        ok: false,
        reason: status === 401 ? 'status 401' : `status ${status} NO`,
        mayPass: false,
      });
    });

    it('an answer outside the contract will not: the same answer would come back', async () => {
      answer = { status: 200, body: { valid: true, category: 'volcano', severity: 'high' } };
      expect(await ai.analyzeReport(report)).toMatchObject({ ok: false, mayPass: false });
    });

    it('a service that cannot be reached may', async () => {
      const offline = new HttpCivicAI({
        CIVIC_AI_URL: 'http://127.0.0.1:9/',
        CIVIC_AI_TOKEN: 't',
        MEDIA_URL_SECRET: SECRET,
        PUBLIC_API_URL: 'https://api.example.test',
      } as Env);
      expect(await offline.analyzeReport(report)).toMatchObject({ ok: false, mayPass: true });
    });

    it("says why: the service's own error code, or what kept the worker from reaching it", async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        answer = { status: 429, body: { error: { code: 'BUDGET_REACHED', message: 'x' } } };
        expect(await ai.analyzeReport(report)).toMatchObject({
          reason: 'status 429 BUDGET_REACHED',
        });
        expect(String(warn.mock.calls.at(-1)?.[0])).toContain('status 429 BUDGET_REACHED');

        // Only a code: a body's other text is never repeated.
        answer = { status: 503, body: { error: { code: 'not a code, some text' } } };
        expect(await ai.analyzeReport(report)).toMatchObject({ reason: 'status 503' });

        const offline = new HttpCivicAI({
          CIVIC_AI_URL: `http://127.0.0.1:${await closedPort()}/`,
          CIVIC_AI_TOKEN: 't',
          MEDIA_URL_SECRET: SECRET,
          PUBLIC_API_URL: 'https://api.example.test',
        } as Env);
        expect(await offline.analyzeReport(report)).toMatchObject({
          reason: 'TypeError ECONNREFUSED',
        });
        expect(String(warn.mock.calls.at(-1)?.[0])).toContain('ECONNREFUSED');
      } finally {
        warn.mockRestore();
      }
    });

    it('names once an optional endpoint the service does not offer, with its switch', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const fresh = new HttpCivicAI({
        CIVIC_AI_URL: (ai as unknown as { env: Env }).env.CIVIC_AI_URL,
        CIVIC_AI_TOKEN: 'ai-test-token',
        MEDIA_URL_SECRET: SECRET,
        PUBLIC_API_URL: 'https://api.example.test',
      } as Env);
      const input = {
        category: 'pothole' as const,
        title: { en: 'Pothole' },
        beforePhotoPaths: ['a.jpg'],
        afterPhotoPaths: ['b.jpg'],
      };
      try {
        answer = { status: 404, body: {} };
        expect(await fresh.verifyResolution(input)).toBeNull();
        expect(await fresh.verifyResolution(input)).toBeNull();
        expect(warn).toHaveBeenCalledTimes(1);
        const line = String(warn.mock.calls[0]?.[0]);
        expect(line).toContain('/verify-resolution');
        expect(line).toContain('FEATURE_VERIFY_RESOLUTION');
      } finally {
        warn.mockRestore();
      }
    });

    it('logs a refused token as an error, and a busy service as a warning', async () => {
      const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        answer = { status: 503, body: {} };
        await ai.analyzeReport(report);
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);

        answer = { status: 401, body: {} };
        await ai.analyzeReport(report);
        expect(error).toHaveBeenCalledTimes(1);
        expect(String(error.mock.calls[0]?.[0])).toContain('401');
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        error.mockRestore();
        warn.mockRestore();
      }
    });
  });
});
