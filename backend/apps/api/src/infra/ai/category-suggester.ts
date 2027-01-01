import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AI_CONTRACT_VERSION,
  AI_OPTIONAL_ENDPOINTS,
  categoryFromKeywords,
  suggestCategoryResponseSchema,
  type CategorySuggestion as SuggestionAnswer,
  type CoreLocale,
  type SuggestCategoryRequest,
} from '@nit/shared';
import { ENV, type Env } from '../../config/env.js';

/**
 * A resident is typing, so not for long. Suggestions measured with a model took 2 s in the
 * median and 3.2 s at the 95th percentile (ai/eval/results): a shorter wait would throw away
 * answers that were already paid for.
 */
/** The category part of a suggestion: the team is found by the caller, from the place. */
export type SuggestedCategory = Pick<SuggestionAnswer, 'category' | 'confidence'>;

export const SUGGESTION_TIMEOUT_MS = 4_000;
/** How sure a keyword match is. Enough to preselect a field the resident can change. */
export const KEYWORD_CONFIDENCE = 0.6;

/**
 * Suggests a category from what a resident typed.
 *
 * Asks the AI service when one is configured, and falls back on keywords whenever it
 * is missing, slow, does not offer the endpoint (404) or answers outside the contract.
 * Never throws: a form must not break because a suggestion could not be made.
 */
@Injectable()
export class CategorySuggester {
  private readonly logger = new Logger(CategorySuggester.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  async suggest(description: string, locale: CoreLocale): Promise<SuggestedCategory> {
    return (await this.fromService({ description, locale })) ?? this.fromKeywords(description);
  }

  fromKeywords(description: string): SuggestedCategory {
    const category = categoryFromKeywords(description);
    return { category, confidence: category ? KEYWORD_CONFIDENCE : 0 };
  }

  private async fromService(body: SuggestCategoryRequest): Promise<SuggestedCategory | null> {
    if (!this.env.CIVIC_AI_URL || !this.env.CIVIC_AI_TOKEN) return null;
    const base = this.env.CIVIC_AI_URL.endsWith('/')
      ? this.env.CIVIC_AI_URL
      : `${this.env.CIVIC_AI_URL}/`;
    const url = new URL(AI_OPTIONAL_ENDPOINTS.suggestCategory.replace(/^\//, ''), base);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.env.CIVIC_AI_TOKEN}`,
          'X-Contract-Version': AI_CONTRACT_VERSION,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(SUGGESTION_TIMEOUT_MS),
      });
      // 404: this service does not offer suggestions. Not worth a log line per keystroke.
      if (response.status === 404) return null;
      if (!response.ok) return this.fail(`status ${response.status}`);
      const parsed = suggestCategoryResponseSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : this.fail('answer does not match the contract');
    } catch (error) {
      return this.fail(error instanceof Error ? error.name : 'error');
    }
  }

  private fail(reason: string): null {
    this.logger.warn(`AI ${AI_OPTIONAL_ENDPOINTS.suggestCategory} failed: ${reason}`);
    return null;
  }
}
