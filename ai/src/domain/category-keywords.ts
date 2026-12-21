import type { IssueCategory } from '@nit/shared';

/**
 * THE CATEGORY A TEXT NAMES, BY KEYWORD
 *
 * What the service can say about a description with no model: the first category
 * whose word appears in it. The words are the backend stand-in's
 * (apps/worker/src/ai/fake-civic-ai.ts), so the service without a model behaves as
 * the backend's own placeholder does. The order matters: "hole in the road" is a
 * pothole, not road damage.
 *
 * It is a baseline and a fallback, not a classifier: "the light at the crossing
 * shows red all day" is filed under street lights.
 */
const KEYWORDS: readonly (readonly [IssueCategory, RegExp])[] = [
  ['pothole', /pothole|hole|حفر|nid/i],
  ['streetlight', /light|lamp|إنارة|ضو|lampadaire/i],
  ['garbage', /garbage|trash|rubbish|نفايات|زبالة|ordures/i],
  ['water_leak', /water|leak|pipe|مياه|مي|fuite/i],
  ['sewage', /sewage|drain|مجارير|صرف|égout/i],
  ['sidewalk', /sidewalk|pavement|رصيف|trottoir/i],
  ['fallen_tree', /tree|شجر|arbre/i],
  ['traffic_sign', /sign|إشارة|panneau/i],
  ['graffiti', /graffiti|كتابة على/i],
  ['stray_animals', /dog|cat|stray|كلاب|قطط|chien/i],
  ['road_damage', /road|asphalt|طريق|route/i],
];

/** The first category one of whose words is in the text, or null when none is. */
export function categoryFromKeywords(text: string): IssueCategory | null {
  return KEYWORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
