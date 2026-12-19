import { z } from 'zod';
import {
  ProviderError,
  type LlmProvider,
  type LlmUsage,
  type ProviderErrorKind,
  type StructuredAnswer,
  type StructuredRequest,
} from '../ports/llm-provider.js';
import type { DailyBudget } from './daily-budget.js';

/** One line per call: numbers and names only, never a prompt, an answer or the key. */
export interface CallLog {
  task: string;
  promptVersion: string;
  model: string;
  provider: string | null;
  outcome: 'ok' | ProviderErrorKind;
  attempts: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
}

export interface OpenRouterOptions {
  apiKey: string;
  /** In OpenRouter's `vendor/model` form. */
  model: string;
  baseUrl?: string;
  budget: DailyBudget;
  log: (entry: CallLog) => void;
  /** A second attempt is made only when at least this much time is left. */
  minRetryBudgetMs?: number;
  /** OpenRouter's `reasoning.effort`. Unset: the model's own default. */
  reasoningEffort?: string;
}

/** One call, then at most one more: after a temporary failure or an unusable answer. */
const MAX_ATTEMPTS = 2;

/** The part of a chat completion this adapter reads (docs checked 2026-12-18). */
const completionSchema = z.object({
  model: z.string().optional(),
  provider: z.string().optional(),
  // An error can arrive inside a 200 once generation has started.
  error: z.object({ message: z.string().optional() }).optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        error: z.object({ message: z.string().optional() }).optional(),
        message: z
          .object({ content: z.string().nullish(), refusal: z.string().nullish() })
          .optional(),
      }),
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      cost: z.number().nullish(),
    })
    .optional(),
});

/** A failed attempt: what kind, and whether asking again could help. */
class Attempt extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly retryable: boolean,
    detail: string,
  ) {
    super(detail);
  }
}

/**
 * Models through OpenRouter's chat completions API.
 *
 * Every request asks for output that follows a JSON schema and for routing only to
 * providers that support it and do not keep or train on the data. The answer is
 * still parsed with the zod schema here: how strictly a provider enforces the
 * schema varies, and the caller is promised a checked value.
 */
export class OpenRouterProvider implements LlmProvider {
  private readonly url: string;
  private readonly minRetryBudgetMs: number;

  constructor(private readonly options: OpenRouterOptions) {
    const base = options.baseUrl ?? 'https://openrouter.ai/api/v1';
    this.url = `${base.replace(/\/$/, '')}/chat/completions`;
    this.minRetryBudgetMs = options.minRetryBudgetMs ?? 4000;
  }

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    const started = Date.now();
    const usage: LlmUsage = { inputTokens: 0, outputTokens: 0, costUsd: null };
    let served = { model: this.options.model, provider: null as string | null };
    let attempts = 0;

    const finish = (outcome: CallLog['outcome']) =>
      this.options.log({
        task: request.task,
        promptVersion: request.promptVersion,
        ...served,
        outcome,
        attempts,
        latencyMs: Date.now() - started,
        ...usage,
      });

    try {
      this.options.budget.check();
      const body = JSON.stringify(this.body(request));
      for (;;) {
        attempts += 1;
        try {
          const completion = await this.call(body, request.deadline);
          served = {
            model: completion.model ?? served.model,
            provider: completion.provider ?? null,
          };
          this.account(completion.usage, usage);
          const value = this.read(completion, request.schema);
          finish('ok');
          return { value, ...served, usage, attempts };
        } catch (error) {
          if (!(error instanceof Attempt)) throw error;
          const timeLeft = request.deadline - Date.now();
          const again =
            error.retryable && attempts < MAX_ATTEMPTS && timeLeft >= this.minRetryBudgetMs;
          if (!again) throw new ProviderError(error.kind, error.message);
        }
      }
    } catch (error) {
      const failure =
        error instanceof ProviderError ? error : new ProviderError('unavailable', 'unexpected');
      finish(failure.kind);
      throw failure;
    }
  }

  private body<T>(request: StructuredRequest<T>) {
    const images = (request.images ?? []).map((jpeg) => ({
      type: 'image_url',
      image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` },
    }));
    return {
      model: this.options.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: [{ type: 'text', text: request.userText }, ...images] },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: request.schemaName,
          strict: true,
          schema: z.toJSONSchema(request.schema),
        },
      },
      // Only providers that honour the schema, and none that keep or train on the data.
      provider: { require_parameters: true, data_collection: 'deny' },
      max_tokens: request.maxOutputTokens,
      ...(this.options.reasoningEffort
        ? { reasoning: { effort: this.options.reasoningEffort } }
        : {}),
    };
  }

  private async call(body: string, deadline: number): Promise<z.infer<typeof completionSchema>> {
    const timeLeft = deadline - Date.now();
    if (timeLeft <= 0) throw new Attempt('timeout', false, 'no time left');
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
        body,
        signal,
      });
      json = await response.json().catch(() => null);
    } catch {
      if (signal.aborted)
        throw new Attempt('timeout', false, 'the provider did not answer in time');
      throw new Attempt('unavailable', true, 'the provider could not be reached');
    }

    if (!response.ok) {
      // The provider's message is not passed on: it can echo parts of the request.
      const { status } = response;
      if (status === 403) throw new Attempt('refused', false, `status ${status}`);
      if (status === 400 || status === 401 || status === 402) {
        throw new Attempt('config', false, `status ${status}: check the key, credits and request`);
      }
      throw new Attempt('unavailable', true, `status ${status}`);
    }

    const parsed = completionSchema.safeParse(json);
    if (!parsed.success) throw new Attempt('unavailable', true, 'unreadable response');
    if (parsed.data.error) throw new Attempt('unavailable', true, 'error inside the response');
    return parsed.data;
  }

  /** A failed attempt was still paid for, so every response is counted. */
  private account(reported: z.infer<typeof completionSchema>['usage'], usage: LlmUsage): void {
    usage.inputTokens += reported?.prompt_tokens ?? 0;
    usage.outputTokens += reported?.completion_tokens ?? 0;
    if (typeof reported?.cost === 'number') {
      usage.costUsd = (usage.costUsd ?? 0) + reported.cost;
      this.options.budget.add(reported.cost);
    }
  }

  private read<T>(completion: z.infer<typeof completionSchema>, schema: z.ZodType<T>): T {
    const choice = completion.choices?.[0];
    if (!choice || choice.error || choice.finish_reason === 'error') {
      throw new Attempt('unavailable', true, 'the provider reported an error');
    }
    if (choice.message?.refusal || choice.finish_reason === 'content_filter') {
      throw new Attempt('refused', false, 'the model declined');
    }
    if (choice.finish_reason === 'length') {
      // Asking again gives the same cut-off answer: the output limit is too low.
      throw new Attempt('bad_output', false, 'the answer was cut off by the output limit');
    }

    let json: unknown;
    try {
      json = JSON.parse(choice.message?.content ?? '');
    } catch {
      throw new Attempt('bad_output', true, 'the answer is not JSON');
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new Attempt('bad_output', true, 'the answer does not follow the schema');
    return parsed.data;
  }
}
