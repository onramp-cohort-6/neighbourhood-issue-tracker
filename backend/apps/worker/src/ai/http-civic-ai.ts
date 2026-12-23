import { Inject, Injectable, Logger } from '@nestjs/common';
import { signedMediaPath } from '@nit/db';
import {
  AI_CONTRACT_VERSION,
  AI_ENDPOINTS,
  CIVIC_AI_TIMEOUT_MS,
  analyzeReportResponseSchema,
  matchFieldRoleResponseSchema,
  translateResponseSchema,
  type AnalyzeReportRequest,
  type CivicAI,
  type FieldRoleCandidate,
  type IssueCategory,
  type LocalizedText,
  type MatchFieldRoleRequest,
  type ReportAnalysis,
  type ReportForAnalysis,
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
 */
@Injectable()
export class HttpCivicAI implements CivicAI, Translator {
  private readonly logger = new Logger(HttpCivicAI.name);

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
    if (!answer.ok) return { ok: false, reason: answer.reason };
    // The vector is checked by the contract but not stored yet.
    const { embedding: _embedding, ...analysis } = answer.value;
    return { ok: true, ...analysis };
  }

  async matchFieldRole(
    issue: { category: IssueCategory; title: LocalizedText; description: LocalizedText | null },
    roles: readonly FieldRoleCandidate[],
  ): Promise<string | null> {
    if (roles.length === 0) return null;
    // LocalizedText allows `undefined` values; JSON leaves them out, as the contract wants.
    const body = {
      issue,
      roles: roles.map((role) => ({ ...role, categories: [...role.categories] })),
    } as MatchFieldRoleRequest;
    const answer = await this.call(AI_ENDPOINTS.matchFieldRole, body, matchFieldRoleResponseSchema);
    return answer.ok ? answer.value.fieldRoleId : null;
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
  ): Promise<{ ok: true; value: z.infer<S> } | { ok: false; reason: string }> {
    const url = new URL(endpoint.replace(/^\//, ''), withSlash(this.env.CIVIC_AI_URL as string));
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.env.CIVIC_AI_TOKEN}`,
          'X-Contract-Version': AI_CONTRACT_VERSION,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CIVIC_AI_TIMEOUT_MS),
      });
      if (!response.ok) return this.fail(endpoint, `status ${response.status}`);
      const parsed = schema.safeParse(await response.json());
      if (!parsed.success) return this.fail(endpoint, 'answer does not match the contract');
      return { ok: true, value: parsed.data };
    } catch (error) {
      return this.fail(endpoint, error instanceof Error ? error.name : 'error');
    }
  }

  private fail(endpoint: string, reason: string): { ok: false; reason: string } {
    this.logger.warn(`AI ${endpoint} failed: ${reason}`);
    return { ok: false, reason };
  }
}

function withSlash(base: string): string {
  return base.endsWith('/') ? base : `${base}/`;
}
