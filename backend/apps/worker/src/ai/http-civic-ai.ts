import { Inject, Injectable, Logger } from '@nestjs/common';
import { signedMediaPath } from '@nit/db';
import { currentLogContext } from '@nit/logging';
import {
  AI_CONTRACT_VERSION,
  AI_ENDPOINTS,
  AI_OPTIONAL_ENDPOINTS,
  CIVIC_AI_TIMEOUT_MS,
  analyzeReportResponseSchema,
  matchDuplicateResponseSchema,
  matchFieldRoleResponseSchema,
  summarizeDigestResponseSchema,
  verifyResolutionResponseSchema,
  translateResponseSchema,
  type AnalyzeReportRequest,
  type CivicAI,
  type DuplicateCandidate,
  type DuplicateMatch,
  type FieldRoleCandidate,
  type FieldRoleMatch,
  type IssueCategory,
  type LocalizedText,
  type MatchDuplicateRequest,
  type MatchFieldRoleRequest,
  type ReportAnalysis,
  type ReportForAnalysis,
  type AiBusy,
  type ResolutionOpinion,
  type SummarizeDigestRequest,
  type SummarizeDigestResponse,
  type VerifyResolutionRequest,
  type TranslateRequest,
  type Translator,
} from '@nit/shared';
import type { z } from 'zod';
import { ENV, type Env } from '../config/env.js';

/**
 * The AI service over HTTP (contract: @nit/shared ai-contract.ts).
 *
 * Never throws and never trusts an answer: a timeout, a non-2xx status or a body that
 * does not match the schema all count as "the AI could not do it", and the pipeline
 * carries on without it.
 *
 * A failure says whether it may pass. The service was busy, down or too slow: asking
 * again is worth it. It refused the request or answered outside the contract: the same
 * answer would come back.
 */
@Injectable()
export class HttpCivicAI implements CivicAI, Translator {
  private readonly logger = new Logger(HttpCivicAI.name);
  /** Optional endpoints already said to be switched off, so each is said once. */
  private readonly notOffered = new Set<string>();

  constructor(@Inject(ENV) private readonly env: Env) {}

  async analyzeReport(report: ReportForAnalysis): Promise<ReportAnalysis> {
    const body: AnalyzeReportRequest = {
      reportId: report.reportId,
      municipalityId: report.municipalityId,
      description: report.description,
      locale: report.locale,
      photoUrls: report.photoPaths.map((path) => this.photoUrl(path)),
      location: report.location,
    };
    const answer = await this.call(AI_ENDPOINTS.analyzeReport, body, analyzeReportResponseSchema);
    if (!answer.ok) return { ok: false, reason: answer.reason, mayPass: answer.mayPass };
    const { embedding, ...analysis } = answer.value;
    return {
      ok: true,
      ...analysis,
      ...(embedding ? { embedding: { model: embedding.model, vector: embedding.vector } } : {}),
    };
  }

  async matchFieldRole(
    issue: { category: IssueCategory; title: LocalizedText; description: LocalizedText | null },
    roles: readonly FieldRoleCandidate[],
  ): Promise<FieldRoleMatch> {
    if (roles.length === 0) return { fieldRoleId: null };
    // LocalizedText allows `undefined` values; JSON leaves them out, as the contract wants.
    const body = {
      issue,
      roles: roles.map((role) => ({ ...role, categories: [...role.categories] })),
    } as MatchFieldRoleRequest;
    const answer = await this.call(AI_ENDPOINTS.matchFieldRole, body, matchFieldRoleResponseSchema);
    if (!answer.ok) return { fieldRoleId: null };
    const { fieldRoleId, meta } = answer.value;
    return { fieldRoleId, ...(meta ? { meta } : {}) };
  }

  async matchDuplicate(
    report: {
      category: IssueCategory;
      title: LocalizedText;
      sceneDescription?: string;
      photoPaths: readonly string[];
    },
    candidates: readonly DuplicateCandidate[],
  ): Promise<DuplicateMatch | null> {
    const photos = (paths: readonly string[]) =>
      paths.slice(0, PHOTOS_PER_SIDE).map((path) => this.photoUrl(path));
    // The service compares photos, so a side without any cannot be compared.
    const comparable = candidates.filter((candidate) => candidate.photoPaths.length > 0);
    if (comparable.length === 0 || report.photoPaths.length === 0) return null;
    const body = {
      report: {
        category: report.category,
        title: report.title,
        ...(report.sceneDescription ? { sceneDescription: report.sceneDescription } : {}),
        photoUrls: photos(report.photoPaths),
      },
      candidates: comparable.map((candidate) => ({
        issueId: candidate.issueId,
        category: candidate.category,
        title: candidate.title,
        photoUrls: photos(candidate.photoPaths),
        distanceMeters: candidate.distanceMeters,
        ageHours: candidate.ageHours,
        similarity: candidate.similarity,
      })),
    } as MatchDuplicateRequest;
    const answer = await this.call(
      AI_OPTIONAL_ENDPOINTS.matchDuplicate,
      body,
      matchDuplicateResponseSchema,
    );
    if (!answer.ok) return null;
    // An issue that was not among the candidates is not an answer.
    const { verdict, issueId, confidence, meta } = answer.value;
    if (issueId !== null && !comparable.some((candidate) => candidate.issueId === issueId)) {
      return null;
    }
    return { verdict, issueId, confidence, ...(meta ? { meta } : {}) };
  }

  async verifyResolution(input: {
    category: IssueCategory;
    title: LocalizedText;
    beforePhotoPaths: readonly string[];
    afterPhotoPaths: readonly string[];
  }): Promise<ResolutionOpinion | AiBusy | null> {
    if (input.beforePhotoPaths.length === 0 || input.afterPhotoPaths.length === 0) return null;
    const photos = (paths: readonly string[]) =>
      paths.slice(0, PHOTOS_PER_SIDE).map((path) => this.photoUrl(path));
    const body = {
      category: input.category,
      title: input.title,
      beforePhotoUrls: photos(input.beforePhotoPaths),
      afterPhotoUrls: photos(input.afterPhotoPaths),
    } as VerifyResolutionRequest;
    const answer = await this.call(
      AI_OPTIONAL_ENDPOINTS.verifyResolution,
      body,
      verifyResolutionResponseSchema,
    );
    // Busy, no connection, a timeout: worth asking again. Anything else is final.
    if (!answer.ok) return answer.mayPass ? { busy: answer.reason } : null;
    const { verdict, confidence, meta } = answer.value;
    return { verdict, confidence, ...(meta ? { meta } : {}) };
  }

  async summarizeDigest(figures: SummarizeDigestRequest): Promise<SummarizeDigestResponse | null> {
    const endpoint = AI_OPTIONAL_ENDPOINTS.summarizeDigest;
    const answer = await this.call(endpoint, figures, summarizeDigestResponseSchema);
    return answer.ok ? answer.value : null;
  }

  async translate(input: {
    text: string;
    from: string;
    to: readonly string[];
  }): Promise<{ [locale: string]: string | undefined }> {
    const body: TranslateRequest = { text: input.text, from: input.from, to: [...input.to] };
    const answer = await this.call(AI_ENDPOINTS.translate, body, translateResponseSchema);
    if (!answer.ok) return {};
    // Only the languages asked for.
    return Object.fromEntries(
      Object.entries(answer.value.translations).filter(([locale]) => input.to.includes(locale)),
    );
  }

  private photoUrl(path: string): string {
    return new URL(
      signedMediaPath(this.env.MEDIA_URL_SECRET as string, path),
      this.env.CIVIC_AI_PHOTO_BASE_URL ?? this.env.PUBLIC_API_URL,
    ).toString();
  }

  private async call<S extends z.ZodType>(
    endpoint: string,
    body: unknown,
    schema: S,
  ): Promise<{ ok: true; value: z.infer<S> } | Failure> {
    const url = new URL(endpoint.replace(/^\//, ''), withSlash(this.env.CIVIC_AI_URL as string));
    // The ID on this job's log lines, so the AI service's lines can be joined to them.
    const { requestId, jobId } = currentLogContext();
    const correlationId = requestId ?? jobId;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.env.CIVIC_AI_TOKEN}`,
          'X-Contract-Version': AI_CONTRACT_VERSION,
          ...(correlationId ? { 'X-Request-Id': correlationId } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CIVIC_AI_TIMEOUT_MS),
      });
      // An optional endpoint the service does not offer: the worker does without. Said
      // once, so a switch nobody meant to leave off is seen in the log and not by its effects.
      if (response.status === 404 && endpoint in SWITCH_OF) {
        if (!this.notOffered.has(endpoint)) {
          this.notOffered.add(endpoint);
          this.logger.warn(
            `AI ${endpoint} is not offered (status 404): the worker goes on without it. If that is not meant, set ${SWITCH_OF[endpoint]}=true on the AI service.`,
          );
        }
        return { ok: false, reason: 'not offered', mayPass: false };
      }
      if (response.status === 401) {
        // A wrong setting, not a bad moment: every call fails until someone fixes it.
        this.logger.error(`AI ${endpoint} refused the token (status 401): check CIVIC_AI_TOKEN`);
        return { ok: false, reason: 'status 401', mayPass: false };
      }
      if (!response.ok) {
        const code = await errorCodeOf(response);
        const reason = code ? `status ${response.status} ${code}` : `status ${response.status}`;
        return this.fail(endpoint, reason, PASSING.has(response.status));
      }
      const parsed = schema.safeParse(await response.json());
      if (!parsed.success) {
        return this.fail(endpoint, 'answer does not match the contract', false);
      }
      return { ok: true, value: parsed.data };
    } catch (error) {
      // The service could not be reached, or did not answer in time.
      return this.fail(endpoint, failureOf(error), true);
    }
  }

  private fail(endpoint: string, reason: string, mayPass: boolean): Failure {
    this.logger.warn(`AI ${endpoint} failed: ${reason}`);
    return { ok: false, reason, mayPass };
  }
}

interface Failure {
  ok: false;
  reason: string;
  mayPass: boolean;
}

/** Statuses of a bad moment (busy, over its limit, model unreachable or too slow). */
const PASSING = new Set([429, 502, 503, 504]);

/** The contract takes three photo links at most per report and per issue. */
const PHOTOS_PER_SIDE = 3;
/** The AI service's setting that switches each optional endpoint on. */
const SWITCH_OF: Record<string, string> = {
  [AI_OPTIONAL_ENDPOINTS.matchDuplicate]: 'FEATURE_MATCH_DUPLICATE',
  [AI_OPTIONAL_ENDPOINTS.verifyResolution]: 'FEATURE_VERIFY_RESOLUTION',
  [AI_OPTIONAL_ENDPOINTS.suggestCategory]: 'FEATURE_SUGGEST_CATEGORY',
  [AI_OPTIONAL_ENDPOINTS.summarizeDigest]: 'FEATURE_SUMMARIZE_DIGEST',
};

/**
 * The service's own error code (`BUDGET_REACHED`, `BUSY`) from its error body. Only a
 * code is taken: nothing else of a body is repeated in a log or kept in a history.
 */
async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    return typeof code === 'string' && /^[A-Z][A-Z_]{1,39}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * Why a call never got an answer: the error's name, and for a network error what the
 * system said (`TypeError ECONNREFUSED`), which the name alone hides.
 */
export function failureOf(error: unknown): string {
  if (!(error instanceof Error)) return 'error';
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(code)
    ? `${error.name} ${code}`
    : error.name;
}

function withSlash(base: string): string {
  return base.endsWith('/') ? base : `${base}/`;
}
