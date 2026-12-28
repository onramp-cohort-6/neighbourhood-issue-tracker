/**
 * THE CATEGORY A TEXT NAMES, BY KEYWORD
 *
 * What the service can say about a description with no model: the first category
 * whose word appears in it. The rules are the backend's own, so the service without a
 * model behaves as the backend's stand-in does.
 *
 * It is a baseline and a fallback, not a classifier.
 */
export { categoryFromKeywords } from '@nit/shared';
