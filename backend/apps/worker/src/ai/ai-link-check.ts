import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { failureOf } from './http-civic-ai.js';

/** A service started beside the worker may need a moment: six tries, five seconds apart. */
const TRIES = 6;
const WAIT_MS = 5_000;
const TIMEOUT_MS = 5_000;

export type AiLink = 'ok' | 'stand_in' | 'refused' | 'unreachable';

/**
 * Asks the AI service at start whether the link works, and says so in the log.
 *
 * Nothing depends on the answer: with the service down or the token wrong, reports are
 * still filed, without an analysis and flagged for review. That is why a broken link is
 * otherwise seen only by its effects, days later. The check never delays the start and
 * never stops the worker.
 */
@Injectable()
export class AiLinkCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(AiLinkCheck.name);

  constructor(
    @Inject(ENV)
    private readonly env: Pick<Env, 'NODE_ENV' | 'CIVIC_AI_URL' | 'CIVIC_AI_TOKEN'>,
  ) {}

  onApplicationBootstrap(): void {
    void this.check();
  }

  /** Never throws. */
  async check({ tries = TRIES, waitMs = WAIT_MS } = {}): Promise<AiLink> {
    const base = this.env.CIVIC_AI_URL;
    if (!base) {
      if (this.env.NODE_ENV === 'production') {
        this.logger.warn(
          'CIVIC_AI_URL is not set: reports are analysed by the stand-in, which knows a few keywords, sees no photo and rejects any report that contains the word "spam".',
        );
      }
      return 'stand_in';
    }
    const url = new URL('health', base.endsWith('/') ? base : `${base}/`);
    let reason = '';
    for (let attempt = 1; attempt <= tries; attempt += 1) {
      if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, waitMs));
      try {
        // With a token the service checks it, as it would on every real call.
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${this.env.CIVIC_AI_TOKEN}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) {
          this.logger.log(`AI service reachable at ${url.origin}, and it accepts the token`);
          return 'ok';
        }
        if (response.status === 401) {
          this.logger.error(
            `The AI service at ${url.origin} refuses this worker's token (status 401): CIVIC_AI_TOKEN is not the same on both sides. Until it is, every report is filed without an analysis.`,
          );
          return 'refused';
        }
        reason = `status ${response.status}`;
      } catch (error) {
        reason = failureOf(error);
      }
    }
    this.logger.error(
      `The AI service at ${url.origin} could not be reached in ${tries} tries (${reason}). Until it can, every report is filed without an analysis.`,
    );
    return 'unreachable';
  }
}
