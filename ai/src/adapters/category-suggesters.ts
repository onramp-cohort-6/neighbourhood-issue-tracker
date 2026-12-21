import type {
  SuggestCategoryRequest,
  SuggestCategoryResponse,
} from '../contract/suggest-category.js';
import { categoryFromKeywords } from '../domain/category-keywords.js';
import type { CategorySuggester } from '../ports/category-suggester.js';
import { ProviderError } from '../ports/llm-provider.js';
import {
  NO_SUGGESTION,
  SUGGEST_CATEGORY_SYSTEM,
  SUGGEST_CATEGORY_VERSION,
  suggestCategoryUserText,
  suggestionSchema,
} from '../prompts/suggest-category.v1.js';
import { inTurn, type ModelWork } from './model-work.js';

/**
 * A form is waiting, so a suggestion gets far less time than an analysis. One that
 * is not there by then is a failure (504), and the form suggests nothing.
 */
export const TIME_FOR_A_SUGGESTION_MS = 5000;
/** The answer is two short fields; the rest of the allowance is the model's reasoning. */
const MAX_OUTPUT_TOKENS = 500;

const NOTHING_TO_SUGGEST: SuggestCategoryResponse = { category: null, confidence: 0 };

/**
 * A category suggested by a model from the text alone: one short call, no photo.
 *
 * The model's "none" becomes `category: null`. Its confidence is passed on within
 * 0 to 1; how sure a suggestion must be to be shown is the form's decision.
 */
export class ModelCategorySuggester implements CategorySuggester {
  constructor(private readonly options: ModelWork) {}

  async suggestCategory(request: SuggestCategoryRequest): Promise<SuggestCategoryResponse> {
    const work = {
      ...this.options,
      deadlineMs: Math.min(this.options.deadlineMs, TIME_FOR_A_SUGGESTION_MS),
    };
    return inTurn(work, async (deadline) => {
      const { value } = await this.options.llm.generate({
        task: 'suggest-category',
        promptVersion: SUGGEST_CATEGORY_VERSION,
        system: SUGGEST_CATEGORY_SYSTEM,
        userText: suggestCategoryUserText(request.description),
        schemaName: 'category_suggestion',
        schema: suggestionSchema,
        maxOutputTokens: Math.min(this.options.maxOutputTokens, MAX_OUTPUT_TOKENS),
        deadline,
      });
      // Checked again here: not every provider holds a model to the schema it was given.
      const checked = suggestionSchema.safeParse(value);
      if (!checked.success) {
        throw new ProviderError('bad_output', 'the suggestion is not one of the categories');
      }
      const { category, confidence } = checked.data;
      if (category === NO_SUGGESTION) return NOTHING_TO_SUGGEST;
      return { category, confidence: Math.min(1, Math.max(0, confidence)) };
    });
  }
}

/** A word was found: more than nothing, far from sure. */
const KEYWORD_CONFIDENCE = 0.5;

/**
 * A category suggested without a model (AI_PROVIDER=stub): the first category one of
 * whose words is in the text, or nothing.
 */
export class KeywordCategorySuggester implements CategorySuggester {
  async suggestCategory(request: SuggestCategoryRequest): Promise<SuggestCategoryResponse> {
    const category = categoryFromKeywords(request.description);
    return category ? { category, confidence: KEYWORD_CONFIDENCE } : NOTHING_TO_SUGGEST;
  }
}
