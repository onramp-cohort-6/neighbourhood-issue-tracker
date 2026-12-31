import {
  DEFAULT_LOCALE,
  LOCALIZED_TEXT_MAX_LENGTH,
  isCoreLocale,
  isSupportedLocale,
  type AnalyzeReportRequest,
  type AnalyzeReportResponse,
  type MatchFieldRoleRequest,
  type TranslateRequest,
} from '@nit/shared';
import type { AnalysisExtras } from '../contract/analysis-extras.js';
import { embeddingText } from '../domain/embedding-text.js';
import type {
  CivicEngine,
  MatchFieldRoleResponse,
  TranslateResponse,
} from '../ports/civic-engine.js';
import type { Embedder } from '../ports/embedder.js';
import { ProviderError, type LlmProvider } from '../ports/llm-provider.js';
import {
  ANALYZE_REPORT_SYSTEM,
  ANALYZE_REPORT_VERSION,
  analysisSchema,
  analyzeReportUserText,
  type Analysis,
} from '../prompts/analyze-report.v3.js';
import {
  MATCH_FIELD_ROLE_SYSTEM,
  MATCH_FIELD_ROLE_VERSION,
  matchFieldRoleUserText,
  teamChoiceSchema,
  teamLabels,
} from '../prompts/match-field-role.v1.js';
import {
  TRANSLATABLE,
  TRANSLATE_SYSTEM,
  TRANSLATE_VERSION,
  translateUserText,
  translationSchema,
} from '../prompts/translate.v1.js';
import type { ConcurrencyLimit } from './concurrency-limit.js';
import { MIN_TIME_TO_ANSWER_MS } from './model-work.js';
import type { PhotoLoader } from './photo-loader.js';

export interface ModelEngineOptions {
  llm: LlmProvider;
  loadPhotos: PhotoLoader;
  /** One request's whole time budget, photo download included. */
  deadlineMs: number;
  /**
   * The most a model may write in one answer, its reasoning included. Too low and
   * answers are cut off, which makes them useless; too high and a runaway answer costs.
   */
  maxOutputTokens: number;
  /** How much model work may run at once; the rest waits its turn. */
  limit: ConcurrencyLimit;
  /** When set, the analysis of a real issue carries a vector for the duplicate search. */
  embedder?: Embedder;
  /** Told why a vector was left out: a reason code, never the text. */
  onEmbeddingSkipped?: (reason: string) => void;
}

const TITLE_MAX_LENGTH = 200;
const SCENE_MAX_LENGTH = 600;
/**
 * A report whose text or photo tries to give the model orders is not trusted to have
 * been judged freely, whatever the model answered. Its confidence is brought down to
 * this value, under any review threshold, so that a person looks at it.
 */
export const SUSPECT_CONFIDENCE = 0.3;
/**
 * The most a vector may add to an analysis. The candidates answer in under a second;
 * one that takes longer is not waited for, and the analysis goes out without it.
 */
const EMBEDDING_TIME_MS = 3000;
/** More teams than any municipality has; it bounds the prompt whatever is sent. */
const MAX_TEAMS_OFFERED = 30;

/**
 * Answers the contract with a vision model.
 *
 * The model decides what the photos show, how a text reads in another language and
 * which of several teams fits. Everything a model must not decide is done here:
 * which language the resident's own words are stored under, that those words are
 * kept exactly as written, the bounds of the confidence, that a title exists at all,
 * and that a team is one of those the municipality sent.
 */
export class ModelEngine implements CivicEngine {
  constructor(private readonly options: ModelEngineOptions) {}

  async analyzeReport(request: AnalyzeReportRequest): Promise<AnalyzeReportResponse> {
    // The clock starts when the request arrives: time spent waiting for a turn counts.
    const deadline = Date.now() + this.options.deadlineMs;
    const text = (request.description ?? '').trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);

    // The photos are downloaded inside the turn: they are what takes the memory.
    return this.options.limit.run(deadline - MIN_TIME_TO_ANSWER_MS, async () => {
      // A second download is worth its time only while the model can still answer after it.
      const photos = await this.options.loadPhotos(request.photoUrls, {
        retryBefore: deadline - MIN_TIME_TO_ANSWER_MS,
      });
      const { value, model } = await this.options.llm.generate({
        task: 'analyze-report',
        promptVersion: ANALYZE_REPORT_VERSION,
        system: ANALYZE_REPORT_SYSTEM,
        userText: analyzeReportUserText(text, photos.length),
        images: photos,
        schemaName: 'report_analysis',
        schema: analysisSchema,
        maxOutputTokens: this.options.maxOutputTokens,
        deadline,
      });
      const answer = toContract(value, text, request.locale);
      // A report that is not a civic issue takes no part in the duplicate search.
      const embedding = answer.valid ? await this.embed(value, text, deadline) : undefined;
      return {
        ...answer,
        ...(embedding && { embedding }),
        meta: {
          model,
          promptVersion: ANALYZE_REPORT_VERSION,
          latencyMs: Date.now() - (deadline - this.options.deadlineMs),
        },
      };
    });
  }

  /**
   * The issue as a vector. It is an extra: whatever goes wrong here, the analysis
   * itself is answered, without a vector.
   */
  private async embed(
    analysis: Analysis,
    residentText: string,
    deadline: number,
  ): Promise<AnalysisExtras['embedding']> {
    const { embedder } = this.options;
    if (!embedder) return undefined;
    const source = {
      category: analysis.category,
      sceneDescription: analysis.sceneDescription,
      residentText,
    };
    try {
      const { model, vector } = await embedder.embed(
        embeddingText(source),
        Math.min(deadline, Date.now() + EMBEDDING_TIME_MS),
      );
      return { model, dimensions: vector.length, vector };
    } catch (error) {
      this.options.onEmbeddingSkipped?.(error instanceof ProviderError ? error.kind : 'unexpected');
      return undefined;
    }
  }

  /**
   * The municipality's own configuration decides first: when exactly one team lists
   * the category, that is the answer and no model is asked. The model only chooses
   * when several teams list it, or none does. Whatever it says, the answer is one of
   * the teams that were sent, or no team.
   */
  async matchFieldRole({ issue, roles }: MatchFieldRoleRequest): Promise<MatchFieldRoleResponse> {
    const listing = roles.filter((role) => role.categories.includes(issue.category));
    const [first, second] = listing;
    if (first && !second) return { fieldRoleId: first.id };
    if (roles.length === 0) return { fieldRoleId: null };

    // Several teams claim the category: the choice is between them. None does: any
    // team may fit by its description, or none.
    const offered = (first ? listing : roles).slice(0, MAX_TEAMS_OFFERED);
    const deadline = Date.now() + this.options.deadlineMs;
    try {
      const { value } = await this.options.limit.run(deadline - MIN_TIME_TO_ANSWER_MS, () =>
        this.options.llm.generate({
          task: 'match-field-role',
          promptVersion: MATCH_FIELD_ROLE_VERSION,
          system: MATCH_FIELD_ROLE_SYSTEM,
          userText: matchFieldRoleUserText(issue, offered),
          schemaName: 'team_choice',
          schema: teamChoiceSchema(offered.length),
          maxOutputTokens: this.options.maxOutputTokens,
          deadline,
        }),
      );
      // A label that was not offered, or "none", finds nothing here.
      const chosen = offered[teamLabels(offered.length).indexOf(value.team)];
      return { fieldRoleId: chosen?.id ?? null };
    } catch (error) {
      // Without the model, a team that lists the category is still a correct
      // destination by the municipality's own rules: the backend's stand-in does the same.
      if (error instanceof ProviderError && first) return { fieldRoleId: first.id };
      throw error;
    }
  }

  async translate(request: TranslateRequest): Promise<TranslateResponse> {
    const into = TRANSLATABLE.filter((locale) => request.to.includes(locale));
    const text = request.text.trim().slice(0, LOCALIZED_TEXT_MAX_LENGTH);
    if (into.length === 0 || text === '') return { translations: {} };

    const deadline = Date.now() + this.options.deadlineMs;
    const { value } = await this.options.limit.run(deadline - MIN_TIME_TO_ANSWER_MS, () =>
      this.options.llm.generate({
        task: 'translate',
        promptVersion: TRANSLATE_VERSION,
        system: TRANSLATE_SYSTEM,
        userText: translateUserText(text, request.from, into),
        schemaName: 'translation',
        schema: translationSchema,
        maxOutputTokens: this.options.maxOutputTokens,
        deadline,
      }),
    );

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

function toContract(
  analysis: Analysis,
  residentText: string,
  appLocale: string,
): AnalyzeReportResponse & AnalysisExtras {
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
    confidence: Math.min(
      analysis.instructionsInInput ? SUSPECT_CONFIDENCE : 1,
      Math.max(0, analysis.confidence),
    ),
    // Not in contract v1 yet (see contract/analysis-extras): the worker drops what
    // it does not know, so these are ready for the day the backend reads them.
    hazards: analysis.hazards,
    ...(isCoreLocale(analysis.detectedLanguage) && { detectedLocale: analysis.detectedLanguage }),
    sceneDescription: analysis.sceneDescription.trim().slice(0, SCENE_MAX_LENGTH) || undefined,
    instructionsInInput: analysis.instructionsInInput,
  };
}
