import {
  DEFAULT_LOCALE,
  LOCALIZED_TEXT_MAX_LENGTH,
  isSupportedLocale,
  type AnalyzeReportRequest,
  type AnalyzeReportResponse,
  type MatchFieldRoleRequest,
  type TranslateRequest,
} from '@nit/shared';
import type {
  CivicEngine,
  MatchFieldRoleResponse,
  TranslateResponse,
} from '../ports/civic-engine.js';
import { ProviderError, type LlmProvider } from '../ports/llm-provider.js';
import {
  ANALYZE_REPORT_SYSTEM,
  ANALYZE_REPORT_VERSION,
  analysisSchema,
  analyzeReportUserText,
  type Analysis,
} from '../prompts/analyze-report.v2.js';
import {
  TRANSLATABLE,
  TRANSLATE_SYSTEM,
  TRANSLATE_VERSION,
  translateUserText,
  translationSchema,
} from '../prompts/translate.v1.js';
import type { PhotoLoader } from './photo-loader.js';

export interface ModelEngineOptions {
  llm: LlmProvider;
  loadPhotos: PhotoLoader;
  /** One request's whole time budget, photo download included. */
  deadlineMs: number;
  /** Answers the endpoints that do not have a model behind them yet. */
  fallback: CivicEngine;
}

/** Room for the model's reasoning as well as the answer: a cut-off answer is useless. */
const MAX_OUTPUT_TOKENS = 2000;
const TITLE_MAX_LENGTH = 200;

/**
 * Answers the contract with a vision model.
 *
 * The model decides what the photos show. Everything a model must not decide is
 * done here: which language the resident's own words are stored under, that those
 * words are kept exactly as written, the bounds of the confidence, and that a title
 * exists at all.
 */
export class ModelEngine implements CivicEngine {
  constructor(private readonly options: ModelEngineOptions) {}

  async analyzeReport(request: AnalyzeReportRequest): Promise<AnalyzeReportResponse> {
    const deadline = Date.now() + this.options.deadlineMs;
    const photos = await this.options.loadPhotos(request.photoUrls);
    const text = (request.description ?? '').trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);

    const { value } = await this.options.llm.generate({
      task: 'analyze-report',
      promptVersion: ANALYZE_REPORT_VERSION,
      system: ANALYZE_REPORT_SYSTEM,
      userText: analyzeReportUserText(text, photos.length),
      images: photos,
      schemaName: 'report_analysis',
      schema: analysisSchema,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      deadline,
    });
    return toContract(value, text, request.locale);
  }

  matchFieldRole(request: MatchFieldRoleRequest): Promise<MatchFieldRoleResponse> {
    return this.options.fallback.matchFieldRole(request);
  }

  async translate(request: TranslateRequest): Promise<TranslateResponse> {
    const into = TRANSLATABLE.filter((locale) => request.to.includes(locale));
    const text = request.text.trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);
    if (into.length === 0 || text === '') return { translations: {} };

    const { value } = await this.options.llm.generate({
      task: 'translate',
      promptVersion: TRANSLATE_VERSION,
      system: TRANSLATE_SYSTEM,
      userText: translateUserText(text, request.from, into),
      schemaName: 'translation',
      schema: translationSchema,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      deadline: Date.now() + this.options.deadlineMs,
    });

    // Only what was asked for, never empty, and never the source handed back as a
    // translation: the backend would store that as if the text existed in that language.
    const translations: Record<string, string> = {};
    for (const locale of into) {
      const translated = value[locale].trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);
      if (translated !== '' && translated.toLowerCase() !== text.toLowerCase()) {
        translations[locale] = translated;
      }
    }
    return { translations };
  }
}

/** The languages that have text, trimmed and cut to what the backend stores. */
function written(texts: Analysis['title'], maxLength: number): Record<string, string> {
  return Object.fromEntries(
    Object.entries(texts)
      .map(([locale, text]) => [locale, text.trim().slice(0, maxLength)] as const)
      .filter(([, text]) => text !== ''),
  );
}

function toContract(analysis: Analysis, residentText: string, appLocale: string) {
  const title = written(analysis.title, TITLE_MAX_LENGTH);
  if (Object.keys(title).length === 0) throw new ProviderError('bad_output', 'no title');

  // The backend treats the text under the app's language as the resident's own words,
  // so the original goes there untouched. The other languages are left to its
  // translation job (/translate), which is not bound by the 20 s limit of this call.
  const ownLocale = isSupportedLocale(appLocale) ? appLocale : DEFAULT_LOCALE;
  const description = residentText ? { [ownLocale]: residentText } : null;

  return {
    valid: analysis.valid,
    category: analysis.category,
    severity: analysis.severity,
    title,
    description,
    confidence: Math.min(1, Math.max(0, analysis.confidence)),
    // Not in contract v1 yet: the route drops these until the contract gains them.
    hazards: analysis.hazards,
    detectedLocale: analysis.detectedLanguage,
    sceneDescription: analysis.sceneDescription,
  };
}
