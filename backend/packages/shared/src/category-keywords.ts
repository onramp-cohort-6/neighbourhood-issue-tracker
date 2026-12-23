import type { IssueCategory } from './issue.js';

/**
 * Words that give a category away, in English, Arabic and French. The first match
 * wins, so the more specific categories come first.
 *
 * A stand-in for the AI, not a classifier: it is what the backend falls back on when
 * the AI service is not there (local development, an outage).
 */
const KEYWORDS: [IssueCategory, RegExp][] = [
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

/** The category a text points to, or null when no keyword is in it. */
export function categoryFromKeywords(text: string): IssueCategory | null {
  return KEYWORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
