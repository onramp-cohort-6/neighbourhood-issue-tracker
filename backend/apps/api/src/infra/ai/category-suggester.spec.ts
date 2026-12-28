import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../../config/env.js';
import { CategorySuggester, KEYWORD_CONFIDENCE } from './category-suggester.js';

describe('CategorySuggester', () => {
  let server: Server;
  let url: string;
  let answer: { status: number; body: unknown } = { status: 200, body: {} };
  let calls: { path: string; authorization?: string; body: unknown }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        calls.push({
          path: req.url ?? '',
          authorization: req.headers.authorization,
          body: JSON.parse(raw || 'null'),
        });
        res.writeHead(answer.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const withService = () =>
    new CategorySuggester({ CIVIC_AI_URL: url, CIVIC_AI_TOKEN: 'ai-test-token-1234' } as Env);

  it('suggests from keywords when no AI service is configured', async () => {
    const suggester = new CategorySuggester({} as Env);
    expect(await suggester.suggest('There is a big pothole here', 'en')).toEqual({
      category: 'pothole',
      confidence: KEYWORD_CONFIDENCE,
    });
    expect(await suggester.suggest('في زبالة بالشارع', 'ar')).toMatchObject({
      category: 'garbage',
    });
    expect(await suggester.suggest('hello there', 'en')).toEqual({ category: null, confidence: 0 });
  });

  it('asks the AI service, with the token, and returns its answer', async () => {
    calls = [];
    answer = { status: 200, body: { category: 'sewage', confidence: 0.91 } };

    expect(await withService().suggest('smells bad near the school', 'en')).toEqual({
      category: 'sewage',
      confidence: 0.91,
    });
    expect(calls).toEqual([
      {
        path: '/suggest-category',
        authorization: 'Bearer ai-test-token-1234',
        body: { description: 'smells bad near the school', locale: 'en' },
      },
    ]);
  });

  it('accepts "nothing to suggest" from the service without falling back', async () => {
    answer = { status: 200, body: { category: null, confidence: 0.2 } };
    expect(await withService().suggest('a pothole', 'en')).toEqual({
      category: null,
      confidence: 0.2,
    });
  });

  it.each([
    ['does not offer suggestions', { status: 404, body: {} }],
    ['fails', { status: 503, body: {} }],
    ['answers outside the contract', { status: 200, body: { category: 'volcano', confidence: 3 } }],
  ])('falls back on keywords when the service %s', async (_case, reply) => {
    answer = reply;
    expect(await withService().suggest('broken street light', 'en')).toEqual({
      category: 'streetlight',
      confidence: KEYWORD_CONFIDENCE,
    });
  });
});
