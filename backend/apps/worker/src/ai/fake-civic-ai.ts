import { Injectable } from '@nestjs/common';
import type {
  CivicAI,
  FieldRoleCandidate,
  IssueCategory,
  IssueSeverity,
  LocalizedText,
  ReportAnalysis,
  ReportForAnalysis,
} from '@nit/shared';

/** Injection token for the AI. The real implementation from the AI package replaces the fake. */
export const CIVIC_AI = Symbol('CIVIC_AI');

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

const TITLES: Record<IssueCategory, LocalizedText> = {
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
 * Stand-in for the AI package with fixed, predictable rules, so the pipeline can be
 * built and tested before the real one exists:
 * - category from keywords in the description (English, Arabic, French); `other` if none
 * - a description containing "spam" is not a valid report
 * - the field role is the first one listing the category
 *
 * It never translates the description: the real one will.
 */
@Injectable()
export class FakeCivicAI implements CivicAI {
  async analyzeReport(report: ReportForAnalysis): Promise<ReportAnalysis> {
    const text = report.description ?? '';
    if (/\bspam\b/i.test(text)) {
      return {
        ok: true,
        valid: false,
        category: 'other',
        severity: 'low',
        title: TITLES.other,
        description: this.asIs(report),
        confidence: 0.9,
      };
    }
    const category = KEYWORDS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
    return {
      ok: true,
      valid: true,
      category,
      severity: SEVERITY[category] ?? 'low',
      title: TITLES[category],
      description: this.asIs(report),
      confidence: category === 'other' ? 0.3 : 0.8,
    };
  }

  async matchFieldRole(
    issue: { category: IssueCategory },
    roles: readonly FieldRoleCandidate[],
  ): Promise<string | null> {
    return roles.find((role) => role.categories.includes(issue.category))?.id ?? null;
  }

  /** The stand-in has no opinion: duplicates are then matched by distance and category. */
  async matchDuplicate(): Promise<null> {
    return null;
  }

  /** The stand-in cannot look at photos, so it has no opinion on a fix. */
  async verifyResolution(): Promise<null> {
    return null;
  }

  private asIs(report: ReportForAnalysis): LocalizedText | null {
    return report.description ? { [report.locale]: report.description } : null;
  }
}
