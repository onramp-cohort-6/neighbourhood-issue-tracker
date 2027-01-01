import 'reflect-metadata';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiLinkCheck } from '../src/ai/ai-link-check.js';
import { AiModule } from '../src/ai/ai.module.js';
import { InfraModule } from '../src/infra/infra.module.js';

const TOKEN = 'ai-test-token-0123456789';
/** No waiting between tries in a test. */
const FAST = { tries: 3, waitMs: 1 };

describe('The check of the link to the AI service at start', () => {
  let server: Server;
  let url = '';
  /** The statuses of the next answers of /health; 200 once it is empty. */
  let statuses: number[] = [];
  let asked: { path: string; headers: IncomingMessage['headers'] }[] = [];
  const logs = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };

  beforeAll(async () => {
    server = createServer((req, res) => {
      asked.push({ path: req.url ?? '', headers: req.headers });
      res.writeHead(statuses.shift() ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  beforeEach(() => {
    statuses = [];
    asked = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      logs[level] = vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });

  afterEach(() => vi.restoreAllMocks());

  const check = (env: { CIVIC_AI_URL?: string; NODE_ENV?: 'production' | 'development' }) =>
    new AiLinkCheck({
      NODE_ENV: env.NODE_ENV ?? 'production',
      CIVIC_AI_URL: env.CIVIC_AI_URL,
      CIVIC_AI_TOKEN: TOKEN,
    });

  it("asks the service's health with the worker's token, and says the link is up", async () => {
    expect(await check({ CIVIC_AI_URL: url }).check(FAST)).toBe('ok');

    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      path: '/v1/health',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(logs.error).not.toHaveBeenCalled();
    expect(logs.log).toHaveBeenCalledTimes(1);
  });

  it('says as an error that the token is refused, and does not ask again', async () => {
    statuses = [401];

    expect(await check({ CIVIC_AI_URL: url }).check(FAST)).toBe('refused');

    expect(asked).toHaveLength(1);
    expect(logs.error).toHaveBeenCalledTimes(1);
    expect(String(logs.error.mock.calls[0]?.[0])).toContain('CIVIC_AI_TOKEN');
    // The token itself is never written.
    expect(JSON.stringify(logs.error.mock.calls)).not.toContain(TOKEN);
  });

  it('waits for a service that is still starting', async () => {
    statuses = [503, 503];

    expect(await check({ CIVIC_AI_URL: url }).check(FAST)).toBe('ok');

    expect(asked).toHaveLength(3);
    expect(logs.error).not.toHaveBeenCalled();
  });

  it('says as an error that the service cannot be reached, after its tries, with the reason', async () => {
    // A port nothing listens on.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const closed = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
    await new Promise<void>((resolve) => probe.close(() => resolve()));

    expect(await check({ CIVIC_AI_URL: closed }).check(FAST)).toBe('unreachable');

    expect(logs.error).toHaveBeenCalledTimes(1);
    const line = String(logs.error.mock.calls[0]?.[0]);
    expect(line).toContain(closed);
    expect(line).toContain('ECONNREFUSED');
  });

  it('says in production that reports are analysed by the stand-in, when no service is set', async () => {
    expect(await check({ NODE_ENV: 'production' }).check(FAST)).toBe('stand_in');
    expect(logs.warn).toHaveBeenCalledTimes(1);
    expect(String(logs.warn.mock.calls[0]?.[0])).toContain('CIVIC_AI_URL');

    logs.warn.mockClear();
    expect(await check({ NODE_ENV: 'development' }).check(FAST)).toBe('stand_in');
    expect(logs.warn).not.toHaveBeenCalled();
    expect(asked).toHaveLength(0);
  });

  it('runs when the worker starts, as part of its AI module', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [InfraModule, AiModule],
    }).compile();
    const started = vi.spyOn(moduleRef.get(AiLinkCheck), 'check').mockResolvedValue('ok');
    await moduleRef.init();
    expect(started).toHaveBeenCalledTimes(1);
    await moduleRef.close();
  });
});
