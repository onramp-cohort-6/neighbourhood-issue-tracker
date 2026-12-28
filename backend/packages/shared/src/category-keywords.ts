import type { IssueCategory } from './issue.js';

/** Letters that Arabic writes in front of a word: "and", "in", "on", "the" (`عالطريق`). */
const ARABIC_PREFIX = '[وف]?[بكلع]?(?:ال|ل)?';

/**
 * Matches whole words only. Parts of words mislead: "whole" is no hole, "located" no cat,
 * and the Arabic for "beautiful" ends in the letters of "water".
 */
function words(latin: string, arabic: string): RegExp {
  return new RegExp(
    `(?<![\\p{L}\\p{M}])(?:${latin}|${ARABIC_PREFIX}(?:${arabic}))(?![\\p{L}\\p{M}])`,
    'iu',
  );
}

/**
 * Words that give a category away, in English, Arabic and French. The first match
 * wins, so the more specific categories come first.
 *
 * A stand-in for the AI, not a classifier: it is what both services fall back on when no
 * model answers (local development, an outage). It cannot tell the problem from the place:
 * "a broken bench near the road" is filed under roads.
 */
const KEYWORDS: readonly (readonly [IssueCategory, RegExp])[] = [
  ['pothole', words('pot ?holes?|holes?|nids?[- ]de[- ]poules?', 'حفر(?:ة|ه|تين|ات)?')],
  [
    'streetlight',
    words(
      'street ?(?:light|lamp)s?|(?<!traffic )lights?|lamps?|lamp ?posts?|lampadaires?',
      '[إا]نار[ةه]|ضوء?|[أا]ضواء',
    ),
  ],
  ['garbage', words('garbage|trash|rubbish|ordures?', 'نفايات|زبال[ةه]')],
  ['water_leak', words('water|leak(?:s|ing|age)?|pipes?|fuites?', 'مياه|مي')],
  ['sewage', words('sewage|sewers?|drains?|[ée]gouts?', 'مجارير|مجرور|صرف\\s+(?:ال)?صحي')],
  ['sidewalk', words('sidewalks?|pavements?|trottoirs?', 'رصيف|[أا]رصفة')],
  ['fallen_tree', words('trees?|arbres?', 'شجر(?:ة|ه|ات)?|[أا]شجار')],
  ['traffic_sign', words('signs?|panneaux?', '[إا]شار(?:ة|ه|ات)')],
  ['graffiti', words('graffitis?', 'كتاب(?:ة|ه|ات)\\s+على')],
  ['stray_animals', words('dogs?|cats?|strays?|chiens?', 'كلاب|كلب|قطط')],
  ['road_damage', words('roads?|asphalt|routes?', 'طريق|طرقات|[إا]سفلت')],
];

/** The category a text points to, or null when no keyword is in it. */
export function categoryFromKeywords(text: string): IssueCategory | null {
  return KEYWORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
