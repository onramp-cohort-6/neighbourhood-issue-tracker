import { Inject, Injectable } from '@nestjs/common';
import {
  CATEGORY_SUGGESTIONS_PER_MINUTE,
  type CategorySuggestion,
  type CategorySuggestionBody,
} from '@nit/shared';
import { deviceKey } from '../../common/auth/device-id.js';
import { AppError } from '../../common/errors/app-error.js';
import { CategorySuggester } from '../../infra/ai/category-suggester.js';
import { FixedWindowCounter } from '../../infra/redis/fixed-window-counter.js';

const WINDOW_SECONDS = 60;

/**
 * Category suggestions for the report form. Each one may cost a call to a model, so a
 * device gets a fixed number per minute: plenty for typing, too few to use the route
 * as a free classifier.
 */
@Injectable()
export class CategorySuggestionService {
  constructor(
    @Inject(CategorySuggester) private readonly suggester: CategorySuggester,
    @Inject(FixedWindowCounter) private readonly counter: FixedWindowCounter,
  ) {}

  async suggest(deviceId: string, body: CategorySuggestionBody): Promise<CategorySuggestion> {
    const key = `nit:category-suggestion:${deviceKey(deviceId)}`;
    const counted = await this.counter.consume(
      key,
      CATEGORY_SUGGESTIONS_PER_MINUTE,
      WINDOW_SECONDS,
    );
    if (!counted) {
      const { secondsLeft } = await this.counter.peek(key);
      throw new AppError('RATE_LIMITED', 'Too many category suggestions in a minute', {
        limit: CATEGORY_SUGGESTIONS_PER_MINUTE,
        retryAfterSeconds: Math.max(secondsLeft, 1),
      });
    }
    return this.suggester.suggest(body.description, body.locale);
  }
}
