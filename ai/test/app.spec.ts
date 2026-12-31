import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';
import { PhotoError } from '../src/media/photo-error.js';
import { ProviderError, type ProviderErrorKind } from '../src/ports/llm-provider.js';

const TOKEN = 'test-token-0123456789abcdef';
const WRONG_TOKEN = 'wrong-token-0123456789abcde';
const OK_HEADERS = { authorization: `Bearer ${TOKEN}`, 'x-contract-version': '1' };

/** Stand-ins for the contract endpoints, which arrive in AI-03. */
const routes: FastifyPluginAsync = async (scope) => {
  scope.post('/echo', async (request) => ({ received: request.body }));
  scope.get('/provider/:kind', async (request) => {
    const { kind } = request.params as { kind: ProviderErrorKind };
    throw new ProviderError(kind, 'detail with sk-or-secret', kind === 'budget' ? 3600 : undefined);
  });
  scope.get('/bad-photo', async () => {
    throw new PhotoError('unreachable', 'status 404 from http://10.0.0.7/internal');
  });
  scope.get('/slow-photo', async () => {
    throw new PhotoError('timed_out', 'http://10.0.0.7/internal');
  });
  scope.get('/boom', async () => {
    throw new Error('connection string postgres://nit:hunter2@db');
  });
};

let app: FastifyInstance | undefined;

function start(logLines?: string[]): FastifyInstance {
  const env = parseEnv({
    CIVIC_AI_TOKEN: TOKEN,
    NODE_ENV: 'test',
    LOG_LEVEL: logLines ? 'info' : 'silent',
  });
  app = buildApp(env, {
    contractRoutes: routes,
    logStream: logLines ? { write: (line: string) => void logLines.push(line) } : undefined,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /health', () => {
  it('answers without a token, so a container health check can call it', async () => {
    const response = await start().inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('answers over a real socket and closes cleanly', async () => {
    const address = await start().listen({ host: '127.0.0.1', port: 0 });
    const response = await fetch(`${address}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  // The worker can ask once at start, with its token, whether the two sides agree on it.
  it('answers a caller that sends the right token', async () => {
    const response = await start().inject({
      method: 'GET',
      url: '/health',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it.each([
    ['a wrong token', `Bearer ${WRONG_TOKEN}`],
    ['the right token under another scheme', `Basic ${TOKEN}`],
    ['an empty bearer value', 'Bearer '],
  ])('tells a caller that sends %s, with 401', async (_case, authorization) => {
    const response = await start().inject({
      method: 'GET',
      url: '/health',
      headers: { authorization },
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });
});

describe('bearer token', () => {
  it.each([
    ['no Authorization header', {}],
    ['a wrong token', { authorization: `Bearer ${WRONG_TOKEN}` }],
    ['the right token under another scheme', { authorization: `Basic ${TOKEN}` }],
    ['the right token with a suffix', { authorization: `Bearer ${TOKEN}x` }],
    ['an empty bearer value', { authorization: 'Bearer ' }],
  ])('refuses %s with 401', async (_case, headers) => {
    const response = await start().inject({
      method: 'POST',
      url: '/echo',
      headers: { ...headers, 'x-contract-version': '1' },
      payload: {},
    });
    expect(response.statusCode).toBe(401);
    expect(response.json().error).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('lets the right token through', async () => {
    const response = await start().inject({
      method: 'POST',
      url: '/echo',
      headers: OK_HEADERS,
      payload: { hello: 'world' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ received: { hello: 'world' } });
  });
});

describe('contract version', () => {
  it.each([
    ['missing', undefined],
    ['newer', '2'],
    ['malformed', 'one'],
  ])('refuses a %s version with 400 and names the supported one', async (_case, version) => {
    const response = await start().inject({
      method: 'POST',
      url: '/echo',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(version ? { 'x-contract-version': version } : {}),
      },
      payload: {},
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({
      code: 'UNSUPPORTED_CONTRACT_VERSION',
      details: { supported: ['1'] },
    });
  });

  it('checks the token first, so a caller without one learns nothing else', async () => {
    const response = await start().inject({ method: 'POST', url: '/echo', payload: {} });
    expect(response.json().error.code).toBe('UNAUTHENTICATED');
  });
});

describe('error format', () => {
  it('answers an unknown path with NOT_FOUND', async () => {
    const response = await start().inject({ method: 'GET', url: '/nope', headers: OK_HEADERS });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('answers a body that is not JSON with VALIDATION_FAILED', async () => {
    const response = await start().inject({
      method: 'POST',
      url: '/echo',
      headers: { ...OK_HEADERS, 'content-type': 'application/json' },
      payload: '{ not json',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['timeout', 504, 'PROVIDER_TIMEOUT'],
    ['unavailable', 503, 'PROVIDER_UNAVAILABLE'],
    ['config', 503, 'PROVIDER_UNAVAILABLE'],
    ['bad_output', 502, 'BAD_MODEL_OUTPUT'],
    ['refused', 502, 'BAD_MODEL_OUTPUT'],
    ['budget', 429, 'BUDGET_REACHED'],
  ])('answers a model failure of kind %s with %i', async (kind, status, code) => {
    const response = await start().inject({
      method: 'GET',
      url: `/provider/${kind}`,
      headers: OK_HEADERS,
    });
    expect(response.statusCode).toBe(status);
    expect(response.json().error).toMatchObject({ code, details: { kind } });
    expect(response.body).not.toContain('sk-or-secret');
    expect(response.headers['retry-after']).toBe(kind === 'budget' ? '3600' : undefined);
  });

  it('answers an unusable photo with 422 and the reason, not the internal detail', async () => {
    const response = await start().inject({
      method: 'GET',
      url: '/bad-photo',
      headers: OK_HEADERS,
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error).toMatchObject({
      code: 'PHOTO_UNUSABLE',
      details: { reason: 'unreachable' },
    });
    expect(response.body).not.toContain('10.0.0.7');
  });

  it('answers a photo that could not be fetched in time with 503: asking again may work', async () => {
    const response = await start().inject({
      method: 'GET',
      url: '/slow-photo',
      headers: OK_HEADERS,
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toMatchObject({
      code: 'PHOTO_UNREACHABLE',
      details: { reason: 'timed_out' },
    });
    expect(response.headers['retry-after']).toBe('5');
    expect(response.body).not.toContain('10.0.0.7');
  });

  it('hides the cause of an unexpected error and gives the request ID to quote', async () => {
    const response = await start().inject({ method: 'GET', url: '/boom', headers: OK_HEADERS });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('hunter2');
    const { error } = response.json();
    expect(error).toMatchObject({ code: 'INTERNAL', message: 'Unexpected error' });
    expect(error.requestId).toBe(response.headers['x-request-id']);
  });
});

describe('request ID', () => {
  it('creates one for every response', async () => {
    const response = await start().inject({ method: 'GET', url: '/health' });
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{16}$/);
  });

  it("keeps the caller's ID, so one report can be followed across services", async () => {
    const response = await start().inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'req_8f2a41c09d3b7e65' },
    });
    expect(response.headers['x-request-id']).toBe('req_8f2a41c09d3b7e65');
  });

  // The worker sends the ID on its own log lines: the request that queued the job, or
  // the job's ID, which for a scheduled job (the weekly digest) holds colons.
  it.each([['repeat:weeklyDigest:1798551510000'], ['notice_mun_demo_109'], ['job.42']])(
    'keeps the ID of a job of the worker (%s)',
    async (inbound) => {
      const response = await start().inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': inbound },
      });
      expect(response.headers['x-request-id']).toBe(inbound);
    },
  );

  it.each([['has spaces and "quotes"'], ['x'.repeat(65)], ['a\tb'], ['a;b'], ['a/b']])(
    'replaces an unsafe inbound ID (%s)',
    async (inbound) => {
      const response = await start().inject({
        method: 'GET',
        url: '/health',
        headers: { 'x-request-id': inbound },
      });
      expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{16}$/);
    },
  );
});

describe('logs', () => {
  it('never contain a token, right or wrong, and carry the request ID', async () => {
    const lines: string[] = [];
    const server = start(lines);
    const ok = await server.inject({
      method: 'POST',
      url: '/echo',
      headers: OK_HEADERS,
      payload: {},
    });
    await server.inject({
      method: 'POST',
      url: '/echo',
      headers: { authorization: `Bearer ${WRONG_TOKEN}`, 'x-contract-version': '1' },
      payload: {},
    });
    await server.inject({ method: 'GET', url: '/boom', headers: OK_HEADERS });

    const log = lines.join('');
    expect(lines.length).toBeGreaterThan(0);
    expect(log).not.toContain(TOKEN);
    expect(log).not.toContain(WRONG_TOKEN);
    expect(log).toContain(String(ok.headers['x-request-id']));
  });
});
