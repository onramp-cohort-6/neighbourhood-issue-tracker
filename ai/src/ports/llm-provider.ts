import type { z } from 'zod';

/**
 * ONE STRUCTURED CALL TO A MODEL
 *
 * Every model call in this service has this shape: fixed instructions, the variable
 * input, optionally photos, and a schema the answer must follow. No chat, no tools.
 */
export interface StructuredRequest<T> {
  /** For logs and accounting, e.g. `analyze-report`. */
  task: string;
  promptVersion: string;
  /** The fixed instructions. Identical on every call, so a provider can cache them. */
  system: string;
  /** The variable part. Resident text goes here, never into `system`. */
  userText: string;
  /** Normalised JPEGs (see media/normalise-photo). */
  images?: readonly Buffer[];
  schemaName: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  /** Epoch milliseconds by which the answer must be in, retries included. */
  deadline: number;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /** Null when the provider did not report it. */
  costUsd: number | null;
}

export interface StructuredAnswer<T> {
  /** Already checked against the request's schema. */
  value: T;
  model: string;
  /** Who served the model, when the gateway says. */
  provider: string | null;
  /** Summed over every attempt. */
  usage: LlmUsage;
  attempts: number;
}

export interface LlmProvider {
  generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>>;
}

/**
 * Why a call produced no answer. The HTTP layer turns each into a status the
 * worker falls back from:
 *
 *   timeout       504  no answer inside the deadline
 *   unavailable   503  provider down, overloaded or unreachable
 *   config        503  our key, credits or request are wrong: needs a person
 *   bad_output    502  the answer did not follow the schema, or was cut off
 *   refused       502  the model or a content filter declined
 *   budget        429  today's spending limit is reached
 */
export type ProviderErrorKind =
  'timeout' | 'unavailable' | 'config' | 'bad_output' | 'refused' | 'budget';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    detail?: string,
    /** For `budget`: when it is worth calling again. */
    readonly retryAfterSeconds?: number,
  ) {
    super(detail ? `${kind}: ${detail}` : kind);
    this.name = 'ProviderError';
  }
}
