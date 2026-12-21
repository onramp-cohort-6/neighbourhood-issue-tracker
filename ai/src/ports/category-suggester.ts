import type {
  SuggestCategoryRequest,
  SuggestCategoryResponse,
} from '../contract/suggest-category.js';

/**
 * WHO SUGGESTS A CATEGORY FROM A DESCRIPTION
 *
 * The route knows only this interface. Behind it is either a model that reads the
 * text, or the keyword rules.
 */
export interface CategorySuggester {
  suggestCategory(request: SuggestCategoryRequest): Promise<SuggestCategoryResponse>;
}
