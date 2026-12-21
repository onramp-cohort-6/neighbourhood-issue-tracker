import { z } from 'zod';
import type { Embedder, Embedding } from '../ports/embedder.js';
import { ProviderError, type ProviderErrorKind } from '../ports/llm-provider.js';
import type { DailyBudget } from './daily-budget.js';

/** One line per call: numbers and names only, never the text or the key. */
export interface EmbeddingCallLog {
  task: 'embed';
  model: string;
  outcome: 'ok' | ProviderErrorKind;
  latencyMs: number;
  inputTokens: number;
  costUsd: number | null;
}

export interface OpenRouterEmbedderOptions {
  apiKey: string;
  /** In OpenRouter's `vendor/model` form. */
  model: string;
  /** The length the backend's column was created with. */
  dimensions: number;
  baseUrl?: string;
  budget: DailyBudget;
  log: (entry: EmbeddingCallLog) => void;
}

/** The part of an embeddings response this adapter reads (docs checked 2026-12-21). */
const responseSchema = z.object({
  data: z.array(z.object({ embedding: z.array(z.number()) })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), cost: z.number().nullish() }).optional(),
});

/**
 * Embeddings through OpenRouter's embeddings API.
 *
 * One attempt and no retry: an embedding is an optional part of an analysis, and a
 * report is better answered without one than answered late. Only providers that do
 * not keep or train on the data are used, as for every other call that carries a
 * resident's words.
 *
 * `dimensions` is checked, not requested: the models of the right size produce it
 * natively and do not accept a size option, and a vector of another length would
 * be refused by the database column anyway. Better to refuse it here, by name.
 */
export class OpenRouterEmbedder implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  private readonly url: string;

  constructor(private readonly options: OpenRouterEmbedderOptions) {
    this.model = options.model;
    this.dimensions = options.dimensions;
    const base = options.baseUrl ?? 'https://openrouter.ai/api/v1';
    this.url = `${base.replace(/\/$/, '')}/embeddings`;
  }

  async embed(text: string, deadline: number): Promise<Embedding> {
    const started = Date.now();
    const usage = { inputTokens: 0, costUsd: null as number | null };
    const finish = (outcome: EmbeddingCallLog['outcome']) =>
      this.options.log({
        task: 'embed',
        model: this.model,
        outcome,
        latencyMs: Date.now() - started,
        ...usage,
      });

    try {
      this.options.budget.check();
      const response = await this.call(text, deadline);
      usage.inputTokens = response.usage?.prompt_tokens ?? 0;
      if (typeof response.usage?.cost === 'number') {
        usage.costUsd = response.usage.cost;
        this.options.budget.add(response.usage.cost);
      }
      const vector = response.data[0]?.embedding ?? [];
      if (vector.length !== this.dimensions) {
        throw new ProviderError(
          'config',
          `the model answered ${vector.length} values, not ${this.dimensions}`,
        );
      }
      if (!vector.every(Number.isFinite)) {
        throw new ProviderError('bad_output', 'the vector holds a value that is not a number');
      }
      finish('ok');
      // Named as it was asked for, not as the provider spells it: the name is what the
      // backend compares to know whether two vectors can be compared.
      return { model: this.model, vector };
    } catch (error) {
      const failure =
        error instanceof ProviderError ? error : new ProviderError('unavailable', 'unexpected');
      finish(failure.kind);
      throw failure;
    }
  }

  private async call(text: string, deadline: number): Promise<z.infer<typeof responseSchema>> {
    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) throw new ProviderError('timeout', 'no time left');
    const signal = AbortSignal.timeout(timeLeft);

    let response: Response;
    let json: unknown;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          input: text,
          encoding_format: 'float',
          provider: { data_collection: 'deny' },
        }),
        signal,
      });
      json = await response.json().catch(() => null);
    } catch {
      if (signal.aborted) throw new ProviderError('timeout', 'the provider did not answer in time');
      throw new ProviderError('unavailable', 'the provider could not be reached');
    }

    if (!response.ok) {
      // The provider's message is not passed on: it can echo parts of the request.
      const { status } = response;
      if (status === 400 || status === 401 || status === 402 || status === 404) {
        throw new ProviderError('config', `status ${status}: check the key, credits and model`);
      }
      throw new ProviderError('unavailable', `status ${status}`);
    }
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) throw new ProviderError('unavailable', 'unreadable response');
    return parsed.data;
  }
}
