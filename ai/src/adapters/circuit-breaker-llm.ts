import {
  ProviderError,
  type LlmProvider,
  type ProviderErrorKind,
  type StructuredAnswer,
  type StructuredRequest,
} from '../ports/llm-provider.js';

export interface CircuitOptions {
  /** This many failures in a row open the circuit. */
  failuresToOpen: number;
  /** How long it stays open before one request is let through to test the provider. */
  cooldownMs: number;
  now?: () => number;
  onChange?: (state: 'open' | 'closed') => void;
}

/** The provider did not answer at all. Every other failure means it is reachable. */
const PROVIDER_IS_DOWN: ReadonlySet<ProviderErrorKind> = new Set(['unavailable', 'timeout']);
/** Failures that say nothing about the provider's health, either way. */
const NOT_ABOUT_THE_PROVIDER: ReadonlySet<ProviderErrorKind> = new Set(['budget', 'config']);

/**
 * Stops calling a provider that is down.
 *
 * Without it, every report during an outage waits for its own timeout before the
 * worker can fall back: seventeen seconds each, with the queue growing behind them.
 * After a few failures in a row the circuit opens and requests fail at once. When
 * the cooldown is over, one request is let through: if it is answered the circuit
 * closes, if not it stays open for another cooldown.
 */
export class CircuitBreakerLlm implements LlmProvider {
  private failures = 0;
  private openUntil = 0;
  private testing = false;
  private readonly now: () => number;

  constructor(
    private readonly inner: LlmProvider,
    private readonly options: CircuitOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  async generate<T>(request: StructuredRequest<T>): Promise<StructuredAnswer<T>> {
    const open = this.failures >= this.options.failuresToOpen;
    if (open) {
      const wait = this.openUntil - this.now();
      if (wait > 0 || this.testing) {
        throw new ProviderError(
          'unavailable',
          'the provider failed repeatedly; not calling it for now',
          Math.max(1, Math.ceil(wait / 1000)),
        );
      }
      this.testing = true;
    }

    try {
      const answer = await this.inner.generate(request);
      this.close();
      return answer;
    } catch (error) {
      const kind = error instanceof ProviderError ? error.kind : 'unavailable';
      if (PROVIDER_IS_DOWN.has(kind)) this.fail();
      else if (!NOT_ABOUT_THE_PROVIDER.has(kind)) this.close();
      throw error;
    } finally {
      if (open) this.testing = false;
    }
  }

  private fail(): void {
    this.failures += 1;
    if (this.failures < this.options.failuresToOpen) return;
    // Announced when it opens, not again each time a test request fails.
    if (this.failures === this.options.failuresToOpen) this.options.onChange?.('open');
    this.openUntil = this.now() + this.options.cooldownMs;
  }

  private close(): void {
    if (this.failures >= this.options.failuresToOpen) this.options.onChange?.('closed');
    this.failures = 0;
  }
}
