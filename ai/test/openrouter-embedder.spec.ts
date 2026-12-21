import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DailyBudget } from '../src/adapters/daily-budget.js';
import { OpenRouterEmbedder, type EmbeddingCallLog } from '../src/adapters/openrouter-embedder.js';
import { ProviderError } from '../src/ports/llm-provider.js';

const KEY = 'sk-or-test-0123456789abcdef0123456789';
const TEXT = 'EMBEDDED-TEXT a pothole beside a pharmacy';
const DIMENSIONS = 8;
const VECTOR = [0.5, -0.5, 0.25, 0, 0.1, -0.1, 0.3, 0.6];

interface Scripted {
  status?: number;
  body?: unknown;
  /** Never answer: the provider hangs. */
  hang?: boolean;
}

/** A local server that plays OpenRouter's embeddings endpoint. */
let server: Server;
let baseUrl: string;
let script: Scripted[] = [];
let received: { url?: string; headers: Record<string, unknown>; body: any }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      received.push({ url: req.url, headers: req.headers, body: JSON.parse(raw) });
      const next = script.shift() ?? { status: 500, body: { error: { code: 500, message: 'x' } } };
      if (next.hang) return;
      res.writeHead(next.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  script = [];
  received = [];
});

const answer = (vector: unknown = VECTOR): Scripted => ({
  body: {
    object: 'list',
    model: 'Vendor/Embed-Model-As-Served',
    data: [{ object: 'embedding', index: 0, embedding: vector }],
    usage: { prompt_tokens: 27, total_tokens: 27, cost: 0.0000003 },
  },
});

function embedder(options: { logs?: EmbeddingCallLog[]; budget?: DailyBudget } = {}) {
  return new OpenRouterEmbedder({
    apiKey: KEY,
    model: 'vendor/embed-model',
    dimensions: DIMENSIONS,
    baseUrl,
    budget: options.budget ?? new DailyBudget(2),
    log: (entry) => options.logs?.push(entry),
  });
}

const soon = () => Date.now() + 5000;

/** The kind of failure, or "resolved" when there was none. */
async function failure(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'resolved';
  } catch (error) {
    return error instanceof ProviderError ? error.kind : 'not a ProviderError';
  }
}

describe('a call to the embeddings endpoint', () => {
  it('sends the text, the model, the key, and asks for providers that keep nothing', async () => {
    script = [answer()];
    await embedder().embed(TEXT, soon());

    const [call] = received;
    expect(call?.url).toBe('/api/v1/embeddings');
    expect(call?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call?.body).toEqual({
      model: 'vendor/embed-model',
      input: TEXT,
      encoding_format: 'float',
      provider: { data_collection: 'deny' },
    });
  });

  it('returns the vector under the name the model was asked for', async () => {
    script = [answer()];
    expect(await embedder().embed(TEXT, soon())).toEqual({
      model: 'vendor/embed-model',
      vector: VECTOR,
    });
  });

  it('logs numbers and names, and nothing of the text or the key', async () => {
    const logs: EmbeddingCallLog[] = [];
    script = [answer()];
    await embedder({ logs }).embed(TEXT, soon());

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      task: 'embed',
      model: 'vendor/embed-model',
      outcome: 'ok',
      inputTokens: 27,
      costUsd: 0.0000003,
    });
    expect(JSON.stringify(logs)).not.toContain('EMBEDDED-TEXT');
    expect(JSON.stringify(logs)).not.toContain(KEY);
  });

  it('counts what it cost against the day’s limit', async () => {
    const budget = new DailyBudget(2);
    script = [answer()];
    await embedder({ budget }).embed(TEXT, soon());
    expect(budget.spentToday).toBeCloseTo(0.0000003, 10);
  });
});

describe('a vector that cannot be stored', () => {
  it('is refused when it has another length than the column, naming both', async () => {
    script = [answer([0.1, 0.2, 0.3])];
    await expect(embedder().embed(TEXT, soon())).rejects.toThrow(/3 values, not 8/);
  });

  it('is refused when the response has no vector at all', async () => {
    script = [{ body: { object: 'list', data: [] } }];
    expect(await failure(embedder().embed(TEXT, soon()))).toBe('unavailable');
  });
});

describe('a provider that fails', () => {
  it('is not asked a second time', async () => {
    const logs: EmbeddingCallLog[] = [];
    script = [{ status: 503, body: { error: { code: 503, message: 'overloaded' } } }, answer()];
    expect(await failure(embedder({ logs }).embed(TEXT, soon()))).toBe('unavailable');
    expect(received).toHaveLength(1);
    expect(logs[0]?.outcome).toBe('unavailable');
  });

  it.each([400, 401, 402, 404])('reports status %i as ours to fix', async (status) => {
    script = [{ status, body: { error: { code: status, message: `echo of ${TEXT}` } } }];
    const error = await embedder()
      .embed(TEXT, soon())
      .catch((caught: unknown) => caught as ProviderError);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).kind).toBe('config');
    // The provider's own message can repeat the request: it is not passed on.
    expect((error as ProviderError).message).not.toContain('EMBEDDED-TEXT');
  });

  it('is given up on at the deadline', async () => {
    script = [{ hang: true }];
    const started = Date.now();
    expect(await failure(embedder().embed(TEXT, Date.now() + 150))).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('is not called at all once the deadline has passed', async () => {
    expect(await failure(embedder().embed(TEXT, Date.now() - 1))).toBe('timeout');
    expect(received).toHaveLength(0);
  });

  it('is not called once the day’s limit is spent', async () => {
    const budget = new DailyBudget(1);
    budget.add(1);
    expect(await failure(embedder({ budget }).embed(TEXT, soon()))).toBe('budget');
    expect(received).toHaveLength(0);
  });
});
