import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  applyLateAnalysis,
  countAnalysisTry,
  findIssuesToAnalyseAgain,
  type IssueToAnalyseAgain,
  type MunicipalityDb,
  type NewIssueEvent,
} from '@nit/db';
import { REANALYSIS_BATCH, type ReportAnalysis } from '@nit/shared';
import { ENV, type Env } from '../config/env.js';
import { ReportPipeline, routingEntry } from './report-pipeline.js';

export interface ReanalysisResult {
  /** Issues that now carry an analysis. */
  analysed: number;
  /** Issues the AI failed on for a reason of their own: one try counted each. */
  failed: number;
  /** Why the run ended early: the service as a whole could not answer. */
  stopped?: string;
}

/** No connection, a refused token, a spent budget, a service that is busy or without its model. */
const SERVICE = /^(TypeError\b|status (401|429)\b|status \d+ (BUSY|PROVIDER_UNAVAILABLE)$)/;
/** No answer in time, from the service or from its model. */
const SLOW = /^(TimeoutError\b|timed out\b|status \d+ PROVIDER_TIMEOUT$)/;

/**
 * Whose failure it is, from its reason (see HttpCivicAI):
 *
 * - `service`: the next issue would fail in the same way. The run stops and no try is
 *   counted, so an outage of a day does not use the tries up.
 * - `slow`: the service hangs, or this one report is slow; it cannot be told apart. The
 *   try is counted, so one report cannot hold the queue for ever, and the run stops, so
 *   a hanging service is not asked ten times.
 * - `own`: something about this report (a photo that cannot be used, a bad answer). The
 *   try is counted and the run goes on.
 */
export function failureKind(reason: string): 'service' | 'slow' | 'own' {
  if (SERVICE.test(reason)) return 'service';
  return SLOW.test(reason) ? 'slow' : 'own';
}

/**
 * ANALYSING AGAIN WHAT THE AI MISSED
 *
 * An issue made while the AI could not be asked is `other`, has no team and waits in
 * the review list. Every hour this asks the AI again about the oldest of them.
 *
 * - A success is written like an analysis at intake: category, severity, title,
 *   description, hazards, vector, a team when the issue has none, and a `classified`
 *   entry. Staff still review it when the AI was unsure.
 * - It only ever fills in. It never merges the issue into another one (a likely
 *   duplicate becomes a suggestion for a manager) and never rejects it ("not a civic
 *   issue" stays with a person): by now the issue has been seen, and may be followed.
 * - A person wins: an issue staff have acted on is not taken, and an answer is dropped
 *   when the issue changed while the AI was asked.
 * - A failure of the issue's own (a photo that cannot be used, a bad answer) counts a
 *   try, three at most. A failure of the whole service stops the run and counts nothing,
 *   so a day of outage does not use the tries up (see `failureKind`).
 */
@Injectable()
export class ReanalysisService {
  private readonly logger = new Logger(ReanalysisService.name);

  constructor(
    @Inject(ReportPipeline) private readonly pipeline: ReportPipeline,
    @Inject(ENV) private readonly env: Pick<Env, 'AI_REVIEW_BELOW_CONFIDENCE'>,
  ) {}

  /** One municipality's turn. `candidates`: the issues to take; the oldest waiting by default. */
  async sweep(db: MunicipalityDb, candidates?: IssueToAnalyseAgain[]): Promise<ReanalysisResult> {
    const result: ReanalysisResult = { analysed: 0, failed: 0 };
    for (const candidate of candidates ?? (await findIssuesToAnalyseAgain(db, REANALYSIS_BATCH))) {
      const row = await this.pipeline.loadReport(candidate.reportId);
      // The report is gone (retention): there is nothing to show the AI.
      if (!row) continue;
      const analysis = await this.pipeline.analyze(row);
      if (!analysis.ok) {
        const kind = failureKind(analysis.reason);
        if (kind !== 'service') {
          await countAnalysisTry(db, candidate.noteId, analysis.reason);
          result.failed += 1;
        }
        if (kind !== 'own') {
          this.logger.warn(`Analysing again stopped for this hour: ${analysis.reason}`);
          return { ...result, stopped: analysis.reason };
        }
        continue;
      }
      if (await this.apply(db, candidate, row, analysis)) result.analysed += 1;
    }
    return result;
  }

  private async apply(
    db: MunicipalityDb,
    candidate: IssueToAnalyseAgain,
    row: NonNullable<Awaited<ReturnType<ReportPipeline['loadReport']>>>,
    analysis: Extract<ReportAnalysis, { ok: true }>,
  ): Promise<boolean> {
    const suspicious = analysis.instructionsInInput === true;
    const unsure = analysis.confidence < this.env.AI_REVIEW_BELOW_CONFIDENCE;
    // Asked outside the transaction: the AI is slow.
    const comparable = analysis.valid && !suspicious;
    const possibleDuplicate = comparable
      ? await this.pipeline.possibleDuplicate(db, row, analysis, candidate.issueId)
      : null;
    // As at intake: the resident said it is not the issue nearby, so a person compares them.
    const apart = row.separate && possibleDuplicate !== null;
    const routing =
      analysis.valid && candidate.fieldRoleId === null
        ? await this.pipeline.matchFieldRole(db, analysis)
        : null;
    const writtenIn = analysis.detectedLocale ?? row.locale;
    const events: NewIssueEvent[] = [
      {
        type: 'classified',
        actorType: 'system',
        data: {
          category: analysis.category,
          confidence: analysis.confidence,
          reanalysed: true,
          ...(analysis.hazards?.length ? { hazards: analysis.hazards } : {}),
          ...(analysis.meta ? { ai: analysis.meta } : {}),
          ...(analysis.valid ? {} : { valid: false }),
          ...(suspicious
            ? { reason: 'INSTRUCTIONS_IN_INPUT' }
            : analysis.valid
              ? {}
              : { reason: 'NOT_CIVIC' }),
        },
      },
      ...(routing ? [routingEntry(routing)] : []),
      ...(possibleDuplicate
        ? [
            {
              type: 'note' as const,
              actorType: 'system' as const,
              data: {
                reason: 'POSSIBLE_DUPLICATE',
                ...possibleDuplicate,
                ...(apart ? { residentSaysDifferent: true } : {}),
              },
            },
          ]
        : []),
    ];
    return db.transaction((tx) =>
      applyLateAnalysis(tx, {
        issueId: candidate.issueId,
        version: candidate.version,
        category: analysis.category,
        severity: analysis.severity,
        title: analysis.title,
        titleMachineTranslated: Object.keys(analysis.title),
        description: analysis.description,
        descriptionMachineTranslated: Object.keys(analysis.description ?? {}).filter(
          (locale) => locale !== writtenIn,
        ),
        hazards: analysis.valid ? (analysis.hazards ?? []) : [],
        embedding: analysis.valid ? (analysis.embedding ?? null) : null,
        fieldRoleId: routing?.fieldRoleId ?? null,
        needsReview: !analysis.valid || suspicious || unsure || apart,
        heldBack: !analysis.valid || suspicious,
        events,
      }),
    );
  }
}
