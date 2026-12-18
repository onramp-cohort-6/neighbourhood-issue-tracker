import {
  DEFAULT_LOCALE,
  LOCALIZED_TEXT_MAX_LENGTH,
  isSupportedLocale,
  type AnalyzeReportRequest,
  type AnalyzeReportResponse,
  type IssueCategory,
  type IssueSeverity,
  type MatchFieldRoleRequest,
} from '@nit/shared';
import type {
  CivicEngine,
  MatchFieldRoleResponse,
  TranslateResponse,
} from '../ports/civic-engine.js';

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

const SEVERITY: Partial<Record<IssueCategory, IssueSeverity>> = {
  water_leak: 'high',
  sewage: 'high',
  fallen_tree: 'high',
  pothole: 'medium',
  streetlight: 'medium',
  garbage: 'medium',
};

const TITLES: Record<IssueCategory, AnalyzeReportResponse['title']> = {
  pothole: { en: 'Pothole', ar: 'حفرة في الطريق', fr: 'Nid-de-poule' },
  road_damage: { en: 'Damaged road', ar: 'طريق متضرر', fr: 'Route endommagée' },
  streetlight: { en: 'Street light out', ar: 'عمود إنارة معطل', fr: 'Lampadaire en panne' },
  garbage: { en: 'Uncollected garbage', ar: 'نفايات غير مجموعة', fr: 'Ordures non ramassées' },
  water_leak: { en: 'Water leak', ar: 'تسرب مياه', fr: "Fuite d'eau" },
  sewage: { en: 'Sewage problem', ar: 'مشكلة صرف صحي', fr: "Problème d'égout" },
  sidewalk: { en: 'Damaged sidewalk', ar: 'رصيف متضرر', fr: 'Trottoir endommagé' },
  traffic_sign: { en: 'Traffic sign problem', ar: 'مشكلة في إشارة السير', fr: 'Panneau abîmé' },
  fallen_tree: { en: 'Fallen tree', ar: 'شجرة متساقطة', fr: 'Arbre tombé' },
  graffiti: { en: 'Graffiti', ar: 'كتابات على الجدران', fr: 'Graffiti' },
  stray_animals: { en: 'Stray animals', ar: 'حيوانات شاردة', fr: 'Animaux errants' },
  other: { en: 'Other issue', ar: 'مشكلة أخرى', fr: 'Autre problème' },
};

/**
 * Answers the contract with fixed rules and no model, so the service runs with no
 * key and no network: for development, for CI, and as the baseline the evaluation
 * compares a real model against.
 *
 * The rules are the backend stand-in's (apps/worker/src/ai/fake-civic-ai.ts), so
 * pointing the worker at this service changes nothing yet: category from keywords
 * in the description, "spam" is not a report, the team is the first one listing the
 * category. It never looks at the photos and never translates.
 */
export class StubEngine implements CivicEngine {
  async analyzeReport(request: AnalyzeReportRequest): Promise<AnalyzeReportResponse> {
    const text = (request.description ?? '').trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);
    // `locale` is the app's language and may be one the backend cannot store.
    const locale = isSupportedLocale(request.locale) ? request.locale : DEFAULT_LOCALE;
    const description = text ? { [locale]: text } : null;

    if (/\bspam\b/i.test(text)) {
      return {
        valid: false,
        category: 'other',
        severity: 'low',
        title: TITLES.other,
        description,
        confidence: 0.9,
      };
    }
    const category = KEYWORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
    return {
      valid: true,
      category,
      severity: SEVERITY[category] ?? 'low',
      title: TITLES[category],
      description,
      confidence: category === 'other' ? 0.3 : 0.8,
    };
  }

  async matchFieldRole({ issue, roles }: MatchFieldRoleRequest): Promise<MatchFieldRoleResponse> {
    return {
      fieldRoleId: roles.find((role) => role.categories.includes(issue.category))?.id ?? null,
    };
  }

  /** A language it cannot translate is left out; it can translate none. */
  async translate(): Promise<TranslateResponse> {
    return { translations: {} };
  }
}
