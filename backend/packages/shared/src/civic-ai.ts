import type { AnswerMeta, SummarizeDigestRequest, SummarizeDigestResponse } from './ai-contract.js';
import type { Hazard } from './hazards.js';
import type { IssueCategory, IssueSeverity } from './issue.js';
import type { CoreLocale, LocalizedText, Locale } from './locale.js';
import type { ResolutionVerdict } from './resolution.js';

/**
 * THE AI CONTRACT
 *
 * How the backend calls the AI package. Maroun owns prompts and models behind it;
 * the backend owns the database, retries and logging. Rules for implementations:
 *
 * - Never throw. A failure returns `{ ok: false }` and the backend carries on: the
 *   issue is created with `needsReview` so staff still get it.
 * - Say whether a failure may pass (`mayPass`): the backend runs such a report again
 *   before it carries on without the analysis.
 * - Return only codes from the lists in @nit/shared (categories, severities).
 * - Stay under `CIVIC_AI_TIMEOUT_MS`; the backend gives up after that.
 *
 * Implementations: `HttpCivicAI` (the AI service, see ai-contract.ts) when
 * `CIVIC_AI_URL` is set, otherwise a fake with fixed rules for development.
 */
export const CIVIC_AI_TIMEOUT_MS = 20_000;

export interface ReportForAnalysis {
  reportId: string;
  municipalityId: string;
  description: string | null;
  locale: Locale;
  /** Paths of the photos in storage. */
  photoPaths: readonly string[];
  location: { lat: number; lng: number };
}

export type ReportAnalysis =
  | {
      ok: true;
      /** False when the report is not a civic issue (spam, a selfie, a blank photo). */
      valid: boolean;
      category: IssueCategory;
      severity: IssueSeverity;
      /** Short title in every language it could write. */
      title: LocalizedText;
      /** The resident's description, translated. Null when there was none. */
      description: LocalizedText | null;
      confidence: number;
      /** What makes it dangerous. Raises the priority. */
      hazards?: Hazard[];
      /** The language the resident really wrote in, when it is not the app's. */
      detectedLocale?: CoreLocale;
      /** What the photos show, for the duplicate check. */
      sceneDescription?: string;
      /** The report tries to give the model orders: staff should look at it. */
      instructionsInInput?: boolean;
      /**
       * The issue as a vector, with the model that made it. Stored with the issue and
       * compared with the vectors of nearby issues in the duplicate check.
       */
      embedding?: IssueEmbedding;
      /** What produced the analysis; no model when its `model` is null. Kept in the issue's history. */
      meta?: AnswerMeta;
    }
  | {
      ok: false;
      /** A short code-like reason (`status 503`, `TimeoutError`). Never resident text. */
      reason: string;
      /**
       * True when asking again may succeed (the service was busy, down or too slow).
       * False or absent when the same answer would come back (a refused request, a bad
       * answer).
       */
      mayPass?: boolean;
    };

export interface IssueEmbedding {
  model: string;
  vector: readonly number[];
}

export interface FieldRoleCandidate {
  id: string;
  name: LocalizedText;
  description: LocalizedText;
  categories: readonly IssueCategory[];
}

/** An open issue near a new report: could the report be about it? */
export interface DuplicateCandidate {
  issueId: string;
  category: IssueCategory;
  title: LocalizedText;
  /** Paths of its report photos in storage, three at most. */
  photoPaths: readonly string[];
  distanceMeters: number;
  ageHours: number;
  /**
   * Cosine similarity (-1 to 1) of the report's vector and the issue's. Null when either
   * has none, or when two different models made them.
   */
  similarity: number | null;
}

export interface DuplicateMatch {
  verdict: 'same' | 'different' | 'unsure';
  /** One of the candidates, or null when the verdict is `different`. */
  issueId: string | null;
  confidence: number;
  /** What produced the verdict, when the service says. */
  meta?: AnswerMeta;
}

export interface FieldRoleMatch {
  /** One of the roles given, or null when none fits. */
  fieldRoleId: string | null;
  /** What chose it, when the service says. A null `model` in it: a rule, not a model. */
  meta?: AnswerMeta;
}

/** Whether a model had a part in an answer: no, when the answer says that a rule decided. */
export function decidedBy(meta: AnswerMeta | undefined): 'ai' | 'rule' {
  return meta && meta.model === null ? 'rule' : 'ai';
}

export interface ResolutionOpinion {
  verdict: ResolutionVerdict;
  confidence: number;
  meta?: AnswerMeta;
}

/**
 * The AI could not be asked, for a reason that may pass (no connection, a timeout, too
 * busy). `busy` says which: whoever asked should ask again later.
 */
export interface AiBusy {
  busy: string;
}

export interface CivicAI {
  analyzeReport(report: ReportForAnalysis): Promise<ReportAnalysis>;
  /**
   * Picks the field role that should handle an issue from the municipality's roles.
   * No role when none fits; the issue then waits for a manager to assign it.
   */
  matchFieldRole(
    issue: { category: IssueCategory; title: LocalizedText; description: LocalizedText | null },
    roles: readonly FieldRoleCandidate[],
  ): Promise<FieldRoleMatch>;
  /**
   * Is the report one of these open issues? Null when it cannot say (the service does
   * not offer it, or failed): the backend then falls back on distance and category.
   */
  matchDuplicate(
    report: {
      category: IssueCategory;
      title: LocalizedText;
      sceneDescription?: string;
      photoPaths: readonly string[];
    },
    candidates: readonly DuplicateCandidate[],
  ): Promise<DuplicateMatch | null>;
  /**
   * Do the photos taken after the work show the reported problem fixed? An opinion
   * only. Null when it cannot say and asking again would change nothing (not offered,
   * refused); `busy` when it could not be asked for a reason that may pass.
   */
  verifyResolution(input: {
    category: IssueCategory;
    title: LocalizedText;
    beforePhotoPaths: readonly string[];
    afterPhotoPaths: readonly string[];
  }): Promise<ResolutionOpinion | AiBusy | null>;
  /** A week's figures in sentences. Null when it cannot (not offered, failed). */
  summarizeDigest(figures: SummarizeDigestRequest): Promise<SummarizeDigestResponse | null>;
}
