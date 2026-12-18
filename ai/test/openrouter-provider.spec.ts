import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DailyBudget } from '../src/adapters/daily-budget.js';
import { OpenRouterProvider, type CallLog } from '../src/adapters/openrouter-provider.js';
import { ProviderError, type StructuredRequest } from '../src/ports/llm-provider.js';

const KEY = 'sk-or-test-0123456789abcdef0123456789';
const SYSTEM = 'SYSTEM-PROMPT-TEXT classify the report';
const USER = 'USER-TEXT a resident wrote this';

const verdictSchema = z.object({
  category: z.enum(['pothole', 'other']),
  confidence: z.number().min(0).max(1),
});
const GOOD = { category: 'pothole', confidence: 0.9 };

interface Scripted {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  /** Never answer: the provider hangs. */
  hang?: boolean;
}

/** A local server that plays OpenRouter: it answers each call with the next scripted reply. */
let server: Server;
let baseUrl: string;
let script: Scripted[] = [];
let received: { headers: Record<string, unknown>; body: any }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body: JSON.parse(raw) });
      const next = script.shift() ?? { status: 500, body: { error: { code: 500, message: 'x' } } };
      if (next.hang) return;
      res.writeHead(next.status ?? 200, { 'content-type': 'application/json', ...next.headers });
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

function completion(content: unknown, change: Record<string, unknown> = {}) {
  return {
    body: {
      model: 'vendor/model-x',
      provider: 'SomeHost',
      choices: [
        {
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: typeof content === 'string' ? content : JSON.stringify(content),
          },
          ...change,
        },
      ],
      usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280, cost: 0.0021 },
    },
  };
}

const unavailable: Scripted = {
  status: 503,
  body: { error: { code: 503, message: 'overloaded' } },
};

function provider(
  options: {
    logs?: CallLog[];
    budget?: DailyBudget;
    minRetryBudgetMs?: number;
    reasoningEffort?: string;
  } = {},
) {
  return new OpenRouterProvider({
    apiKey: KEY,
    model: 'vendor/model-x',
    baseUrl,
    budget: options.budget ?? new DailyBudget(100),
    minRetryBudgetMs: options.minRetryBudgetMs ?? 200,
    reasoningEffort: options.reasoningEffort,
    log: (entry) => options.logs?.push(entry),
  });
}

function request(change: Partial<StructuredRequest<unknown>> = {}) {
  return {
    task: 'analyze-report',
    promptVersion: 'analyze-report.v1',
    system: SYSTEM,
    userText: USER,
    schemaName: 'verdict',
    schema: verdictSchema,
    maxOutputTokens: 300,
    deadline: Date.now() + 5000,
    ...change,
  } as StructuredRequest<z.infer<typeof verdictSchema>>;
}

async function kindOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return (error as ProviderError).kind;
}

describe('the request it sends', () => {
  it('asks for structured output, privacy-safe routing, and identifies itself', async () => {
    script = [completion(GOOD)];
    await provider().generate(request({ images: [Buffer.from('JPEGBYTES')] }));

    const [{ headers, body }] = received as [(typeof received)[number]];
    expect(headers.authorization).toBe(`Bearer ${KEY}`);
    expect(body.model).toBe('vendor/model-x');
    expect(body.max_tokens).toBe(300);
    expect(body.provider).toEqual({ require_parameters: true, data_collection: 'deny' });
    expect(body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'verdict', strict: true },
    });
    expect(body.response_format.json_schema.schema).toMatchObject({
      type: 'object',
      required: ['category', 'confidence'],
      additionalProperties: false,
    });
    expect(body.messages[0]).toEqual({ role: 'system', content: SYSTEM });
    expect(body.messages[1].content).toEqual([
      { type: 'text', text: USER },
      {
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${Buffer.from('JPEGBYTES').toString('base64')}` },
      },
    ]);
  });

  it('limits the model’s reasoning only when asked to', async () => {
    script = [completion(GOOD), completion(GOOD)];
    await provider().generate(request());
    await provider({ reasoningEffort: 'low' }).generate(request());
    expect(received[0]?.body).not.toHaveProperty('reasoning');
    expect(received[1]?.body.reasoning).toEqual({ effort: 'low' });
  });

  it('sends text alone when there is no photo', async () => {
    script = [completion(GOOD)];
    await provider().generate(request());
    expect(received[0]?.body.messages[1].content).toEqual([{ type: 'text', text: USER }]);
  });
});

describe('a good answer', () => {
  it('comes back parsed, with who answered and what it cost', async () => {
    script = [completion(GOOD)];
    const answer = await provider().generate(request());
    expect(answer).toEqual({
      value: GOOD,
      model: 'vendor/model-x',
      provider: 'SomeHost',
      usage: { inputTokens: 1200, outputTokens: 80, costUsd: 0.0021 },
      attempts: 1,
    });
  });
});

describe('when the provider fails', () => {
  it('tries once more after a temporary failure', async () => {
    script = [unavailable, completion(GOOD)];
    const answer = await provider().generate(request());
    expect(answer.attempts).toBe(2);
    expect(received).toHaveLength(2);
  });

  it('gives up after the second failure, never a third call', async () => {
    script = [unavailable, unavailable, completion(GOOD)];
    expect(await kindOf(provider().generate(request()))).toBe('unavailable');
    expect(received).toHaveLength(2);
  });

  it('does not retry when too little of the time budget is left', async () => {
    script = [unavailable, completion(GOOD)];
    const work = provider({ minRetryBudgetMs: 60_000 }).generate(request());
    expect(await kindOf(work)).toBe('unavailable');
    expect(received).toHaveLength(1);
  });

  it('stops at the deadline when the provider hangs', async () => {
    script = [{ hang: true }];
    const started = Date.now();
    const work = provider().generate(request({ deadline: Date.now() + 400 }));
    expect(await kindOf(work)).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(2000);
    expect(received).toHaveLength(1);
  });

  it('treats an error inside a 200 response as a failure, and retries it', async () => {
    script = [
      { status: 200, body: { error: { code: 502, message: 'upstream' } } },
      completion(GOOD),
    ];
    expect((await provider().generate(request())).attempts).toBe(2);
  });

  it.each([
    ['a wrong key', 401],
    ['no credits left', 402],
    ['a request it rejects', 400],
  ])('does not retry %s, and keeps the key out of the error', async (_case, status) => {
    script = [{ status, body: { error: { code: status, message: `bad ${KEY}` } } }];
    const error = await provider()
      .generate(request())
      .catch((thrown: unknown) => thrown as ProviderError);
    expect((error as ProviderError).kind).toBe('config');
    expect(String((error as ProviderError).message)).not.toContain(KEY);
    expect(received).toHaveLength(1);
  });
});

describe('when the answer is not usable', () => {
  it.each([
    ['text that is not JSON', 'Sure! Here is the classification.'],
    ['JSON outside the schema', { category: 'crater', confidence: 0.9 }],
    ['nothing at all', ''],
  ])('asks once more after %s', async (_case, bad) => {
    script = [completion(bad), completion(GOOD)];
    const answer = await provider().generate(request());
    expect(answer).toMatchObject({ value: GOOD, attempts: 2 });
  });

  it('gives up after a second unusable answer', async () => {
    script = [completion('nope'), completion('still nope'), completion(GOOD)];
    expect(await kindOf(provider().generate(request()))).toBe('bad_output');
    expect(received).toHaveLength(2);
  });

  it.each([
    ['says it refuses', completion('', { message: { content: null, refusal: 'I cannot help' } })],
    ['stops on its content filter', completion('', { finish_reason: 'content_filter' })],
    [
      'is blocked by moderation',
      { status: 403, body: { error: { code: 403, message: 'flagged' } } },
    ],
  ])('does not ask again when the model %s', async (_case, reply) => {
    script = [reply, completion(GOOD)];
    expect(await kindOf(provider().generate(request()))).toBe('refused');
    expect(received).toHaveLength(1);
  });

  it('does not ask again when the answer was cut off by the output limit', async () => {
    script = [completion('{"category":"pot', { finish_reason: 'length' }), completion(GOOD)];
    expect(await kindOf(provider().generate(request()))).toBe('bad_output');
    expect(received).toHaveLength(1);
  });
});

describe('the daily budget', () => {
  it('stops calling the provider once the day’s limit is spent', async () => {
    const budget = new DailyBudget(0.004);
    const limited = provider({ budget });
    script = [completion(GOOD), completion(GOOD), completion(GOOD)];

    await limited.generate(request()); // 0.0021 spent
    await limited.generate(request()); // 0.0042 spent: over the limit now

    const error = await limited.generate(request()).catch((thrown: unknown) => thrown);
    expect((error as ProviderError).kind).toBe('budget');
    expect((error as ProviderError).retryAfterSeconds).toBeGreaterThan(0);
    expect(received).toHaveLength(2);
  });

  it('counts what a failed attempt cost too', async () => {
    const budget = new DailyBudget(100);
    script = [completion('not json'), completion(GOOD)];
    await provider({ budget }).generate(request());
    expect(budget.spentToday).toBeCloseTo(0.0042, 10);
  });
});

describe('what it logs', () => {
  it('records each call by its numbers, never by its content or the key', async () => {
    const logs: CallLog[] = [];
    script = [unavailable, completion(GOOD)];
    await provider({ logs }).generate(request());

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      task: 'analyze-report',
      promptVersion: 'analyze-report.v1',
      model: 'vendor/model-x',
      provider: 'SomeHost',
      outcome: 'ok',
      attempts: 2,
      inputTokens: 1200,
      outputTokens: 80,
      costUsd: 0.0021,
    });
    expect(logs[0]?.latencyMs).toBeGreaterThanOrEqual(0);
    const written = JSON.stringify(logs);
    for (const secret of [KEY, 'SYSTEM-PROMPT-TEXT', 'USER-TEXT', 'pothole']) {
      expect(written).not.toContain(secret);
    }
  });

  it('records a failure with its kind', async () => {
    const logs: CallLog[] = [];
    script = [{ status: 401, body: { error: { code: 401, message: 'no' } } }];
    await provider({ logs })
      .generate(request())
      .catch(() => undefined);
    expect(logs[0]).toMatchObject({ outcome: 'config', attempts: 1 });
  });
});
