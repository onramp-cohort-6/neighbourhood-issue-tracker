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
import { categoryFromKeywords } from '../domain/category-keywords.js';
import type {
  CivicEngine,
  MatchFieldRoleResponse,
  TranslateResponse,
} from '../ports/civic-engine.js';
import { NO_MODEL } from './model-work.js';
import type { PhotoLoader } from './photo-loader.js';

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
 *
 * Given `loadPhotos`, it downloads a report's photos before answering and refuses the
 * report when none can be used, as a model-backed service does. The answer stays the same.
 */
export class StubEngine implements CivicEngine {
  constructor(private readonly loadPhotos?: PhotoLoader) {}

  async analyzeReport(request: AnalyzeReportRequest): Promise<AnalyzeReportResponse> {
    await this.loadPhotos?.(request.photoUrls);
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
        meta: NO_MODEL,
      };
    }
    const category = categoryFromKeywords(text) ?? 'other';
    return {
      valid: true,
      category,
      severity: SEVERITY[category] ?? 'low',
      title: TITLES[category],
      description,
      // A keyword it knows: as sure as a fixed rule gets, so above the review threshold.
      confidence: category === 'other' ? 0.3 : 0.95,
      meta: NO_MODEL,
    };
  }

  async matchFieldRole({ issue, roles }: MatchFieldRoleRequest): Promise<MatchFieldRoleResponse> {
    return {
      fieldRoleId: roles.find((role) => role.categories.includes(issue.category))?.id ?? null,
      meta: NO_MODEL,
    };
  }

  /** A language it cannot translate is left out; it can translate none. */
  async translate(): Promise<TranslateResponse> {
    return { translations: {}, meta: NO_MODEL };
  }
}
