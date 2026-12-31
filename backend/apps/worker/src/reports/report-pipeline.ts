import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TenantDbProvider,
  addFollower,
  addReportToIssue,
  and,
  asc,
  createIssueFromReport,
  eq,
  findDuplicateCandidate,
  findIssueOfReport,
  findNearbyOpenIssues,
  adoptUnassignedReports,
  findReportsToRunAgain,
  latLngOf,
  lockCategory,
  mainSchema,
  municipalitySchema,
  sql,
  localizedFrom,
  type MainDb,
  type MunicipalityDb,
  type MunicipalityTx,
  type NewIssueEvent,
  type Report,
  withoutQueryParameters,
} from '@nit/db';
import {
  CIVIC_AI_TIMEOUT_MS,
  CORE_LOCALES,
  DEFAULT_LOCALE,
  DUPLICATE_AUTO_CONFIDENCE,
  DUPLICATE_MAX_CANDIDATES,
  UNCLASSIFIED_TITLE,
  REPORT_MAX_ATTEMPTS,
  type AnswerMeta,
  type CivicAI,
  type CoreLocale,
  decidedBy,
  type DuplicateMatch,
  type FieldRoleCandidate,
  type IssueCategory,
  isOpen,
  type ReportAnalysis,
} from '@nit/shared';
import { CIVIC_AI } from '../ai/fake-civic-ai.js';
import { ENV, type Env } from '../config/env.js';
import { MAIN_DB } from '../infra/infra.module.js';

const { report } = mainSchema;

/** Resolves to `fallback` if the AI has not answered in time. The AI must never hold a job. */
async function withTimeout<T>(work: Promise<T>, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), CIVIC_AI_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
const { fieldRole } = municipalitySchema;

export type PipelineOutcome =
  | {
      result: 'created' | 'upvoted' | 'rejected';
      issueId: string;
      municipalityId: string;
      /** The sender follows the issue once this follower confirms the address. */
      confirmFollower?: string;
    }
  | { result: 'unassigned' }
  | { result: 'skipped'; reason: 'not_found' | 'already_processed' };

/**
 * The AI could not analyse the report, for a reason that may pass. Thrown while the job
 * has attempts left, so the queue runs the report again after its backoff.
 */
export class AnalysisNotReadyError extends Error {
  constructor(reason: string) {
    super(`The AI could not analyse the report yet: ${reason}`);
    this.name = 'AnalysisNotReadyError';
  }
}

type ReportRow = Pick<
  Report,
  | 'id'
  | 'refCode'
  | 'municipalityId'
  | 'description'
  | 'category'
  | 'locale'
  | 'photos'
  | 'separate'
  | 'followEmail'
  | 'status'
  | 'attempts'
  | 'createdAt'
> & { lat: number; lng: number };

/** Which attempt of its job a run is: BullMQ makes `of` of them before the job fails. */
export interface JobAttempt {
  attempt: number;
  of: number;
}

/** The team an issue goes to, and what chose it. */
export interface Routing {
  fieldRoleId: string;
  /** `rule`: the service says no model was asked (one team alone lists the category). */
  matchedBy: 'ai' | 'rule';
  meta?: AnswerMeta;
}

/**
 * The history entry of a routing. Without it the detail of an issue could not say why
 * it is with this team.
 */
export function routingEntry(routing: Routing): NewIssueEvent {
  return {
    type: 'assigned',
    actorType: 'system',
    data: {
      fieldRoleId: routing.fieldRoleId,
      matchedBy: routing.matchedBy,
      ...(routing.meta ? { ai: routing.meta } : {}),
    },
  };
}

/** What a history entry keeps of the AI's opinion on a duplicate. */
function byTheAi(match: DuplicateMatch): Record<string, unknown> {
  return {
    matchedBy: 'ai',
    verdict: match.verdict,
    confidence: match.confidence,
    ...(match.meta ? { ai: match.meta } : {}),
  };
}

/** The AI's opinion on whether a report is an issue that is already open. */
interface Judged {
  match: DuplicateMatch;
  /** False when it names an issue it could not compare the report with. */
  compared: boolean;
  /** The issues it was shown. */
  seen: ReadonlySet<string>;
}

/**
 * REPORT -> ISSUE
 *
 *   1. load the report (main DB); stop if it was already processed
 *   2. no municipality covers it: leave it in the unassigned pool
 *   3. AI: valid? category, severity, title. "Not a civic issue" rejects the report only
 *      when the AI was sure and the report gave it no orders; otherwise a person decides
 *      (the issue is created `reported` with `needsReview`). A failure that may pass
 *      (busy, down, too slow) ends this attempt while the job has more, so the report is
 *      run again. On the last attempt, and for any other failure, the report goes on
 *      without the AI: failure = needs review.
 *   4. is it an issue that is already open? The AI compares the report with the open
 *      issues within 150 m. Without an AI opinion: same category within 150 m.
 *   5. municipality DB, one transaction, category locked:
 *        the same issue -> add the report as an upvote
 *        otherwise -> create the issue, routed to the field role the AI picks, with a
 *        note for staff when the AI was not sure
 *   6. mark the report routed (main DB)
 *
 * Every step can run twice safely: the report ID is the key of `issue_report`, so a
 * retry after a crash between 5 and 6 finds the issue it already created.
 */
@Injectable()
export class ReportPipeline {
  private readonly logger = new Logger(ReportPipeline.name);

  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(CIVIC_AI) private readonly ai: CivicAI,
    @Inject(ENV)
    private readonly env: Pick<
      Env,
      'AI_REVIEW_BELOW_CONFIDENCE' | 'MEDIA_URL_SECRET' | 'FOLLOW_CONFIRM_URL'
    >,
  ) {}

  /**
   * `job` says which attempt of its job this run is. While attempts are left, a run that
   * throws is run again by the queue. On the last one (the default: a single attempt)
   * the report ends as an issue with or without the AI, and a run that still throws
   * leaves the report to the sweep.
   */
  async process(
    reportId: string,
    job: JobAttempt = { attempt: 1, of: 1 },
  ): Promise<PipelineOutcome> {
    const row = await this.load(reportId);
    if (!row) return { result: 'skipped', reason: 'not_found' };
    if (row.status !== 'received') return { result: 'skipped', reason: 'already_processed' };

    // `attempts` counts jobs, not the attempts of one job: the sweep spaces jobs out,
    // and a report is given up on after REPORT_MAX_ATTEMPTS of them.
    const jobs = row.attempts + (job.attempt === 1 ? 1 : 0);
    if (job.attempt === 1) {
      await this.mainDb.update(report).set({ attempts: jobs }).where(eq(report.id, reportId));
    }
    const attemptsLeft = job.attempt < job.of;

    try {
      if (!row.municipalityId) {
        await this.mainDb
          .update(report)
          .set({ status: 'unassigned' })
          .where(and(eq(report.id, reportId), eq(report.status, 'received')));
        return { result: 'unassigned' };
      }

      const tenantDb = await this.tenants.forMunicipality(row.municipalityId);
      const outcome = await this.route(row, row.municipalityId, tenantDb, attemptsLeft);
      const confirmFollower = await this.follow(row, outcome);

      await this.mainDb
        .update(report)
        .set({
          status: 'routed',
          issueId: outcome.issueId,
          routedAt: sql`now()`,
          lastError: null,
          followEmail: null,
        })
        .where(eq(report.id, reportId));
      return confirmFollower ? { ...outcome, confirmFollower } : outcome;
    } catch (thrown) {
      // A failed insert of the issue would otherwise carry the resident's words.
      const error = withoutQueryParameters(thrown);
      await this.mainDb
        .update(report)
        .set({ lastError: error instanceof Error ? error.message.slice(0, 500) : String(error) })
        .where(eq(report.id, reportId));
      if (!attemptsLeft && jobs >= REPORT_MAX_ATTEMPTS) {
        this.logger.error(
          `Report ${reportId} was given up on after ${jobs} jobs: it stays "received" and nobody sees it. The reason is in report.last_error.`,
        );
      }
      throw error;
    }
  }

  /**
   * Reports still `received` whose next job is due: their job was lost or failed. Each
   * job comes after twice as long as the one before (see `findReportsToRunAgain`).
   */
  findStuck(limit = 500): Promise<{ id: string; attempts: number }[]> {
    return findReportsToRunAgain(this.mainDb, limit);
  }

  /**
   * Hands the reports of the unassigned pool to the municipality whose outline now covers
   * their place. They are `received` again, so `findStuck` returns them next.
   */
  adoptUnassigned(): Promise<{ id: string; municipalityId: string }[]> {
    return adoptUnassignedReports(this.mainDb);
  }

  private async route(
    row: ReportRow,
    municipalityId: string,
    tenantDb: MunicipalityDb,
    attemptsLeft: boolean,
  ): Promise<Extract<PipelineOutcome, { issueId: string }>> {
    const analysis = await this.analyze(row);
    if (!analysis.ok && analysis.mayPass && attemptsLeft) {
      throw new AnalysisNotReadyError(analysis.reason);
    }
    const location = { lat: row.lat, lng: row.lng };
    const valid = analysis.ok && analysis.valid;
    // A report that tries to give the model orders may have steered its answer. It always
    // becomes an issue of its own: as a +1 on another issue, nobody would look at it.
    const suspicious = analysis.ok && analysis.instructionsInInput === true;
    // The AI answered but was not sure: staff check what it chose.
    const unsure = analysis.ok && analysis.confidence < this.env.AI_REVIEW_BELOW_CONFIDENCE;
    // "Not a civic issue" hides the report from everyone, so it takes a sure answer that
    // nothing steered. In doubt the issue is created and a person decides.
    const rejected = analysis.ok && !analysis.valid && !suspicious && !unsure;

    // Decided outside the transaction first (the AI is slow), so the AI is not asked to
    // route an issue that is about to become an upvote. Checked again under the lock below.
    const judged = valid && analysis.ok ? await this.judgeDuplicate(tenantDb, row, analysis) : null;
    const sameAs =
      !suspicious &&
      judged?.match.verdict === 'same' &&
      judged.match.confidence >= DUPLICATE_AUTO_CONFIDENCE
        ? judged.match.issueId
        : null;
    // The AI named an issue without being sure enough to merge: staff get a suggestion.
    const maybeSameAs = judged && !sameAs ? judged.match.issueId : null;
    const likelyDuplicate =
      valid && analysis.ok && !suspicious
        ? (sameAs ??
          (await this.byFixedRule(tenantDb, { category: analysis.category, location, judged })))
        : null;
    // The resident was shown the issues nearby and said this is another one: it is never
    // merged here. Staff get the nearby issue as a suggestion and can merge the two.
    const apart = row.separate && !suspicious;
    const suggested = apart ? (likelyDuplicate ?? maybeSameAs) : maybeSameAs;
    const routing =
      valid && analysis.ok && (!likelyDuplicate || apart)
        ? await this.matchFieldRole(tenantDb, analysis)
        : null;

    return tenantDb.transaction(async (tx) => {
      // A retry (or a second run started by the sweep) after this report was already
      // saved: report what was saved, whatever the AI says this time.
      const done = await findIssueOfReport(tx, row.id);
      if (done) {
        return {
          result: done.original ? ('created' as const) : ('upvoted' as const),
          issueId: done.issueId,
          municipalityId,
        };
      }
      if (valid && analysis.ok && !suspicious && !apart) {
        await lockCategory(tx, analysis.category);
        const duplicate = await this.duplicateUnderLock(tx, {
          category: analysis.category,
          location,
          judged,
          sameAs,
        });
        if (duplicate) {
          await addReportToIssue(tx, { ...duplicate, reportId: row.id, photos: row.photos });
          return { result: 'upvoted' as const, issueId: duplicate.issueId, municipalityId };
        }
      }

      const writtenIn = (analysis.ok && analysis.detectedLocale) || row.locale;
      const fallbackTitle = Object.fromEntries(
        CORE_LOCALES.map((locale) => [locale, UNCLASSIFIED_TITLE[locale](row.refCode)]),
      );
      const { issueId } = await createIssueFromReport(tx, {
        reportId: row.id,
        refCode: row.refCode,
        status: rejected ? 'rejected' : 'reported',
        // Without an analysis, what the resident chose says more than "other"; it stays
        // flagged and held back, and a later analysis replaces it.
        category: analysis.ok ? analysis.category : (row.category ?? 'other'),
        residentCategory: row.category,
        severity: analysis.ok ? analysis.severity : 'medium',
        title: analysis.ok ? analysis.title : fallbackTitle,
        // The placeholder is nobody's words: a title staff write replaces it in every language.
        titleMachineTranslated: Object.keys(analysis.ok ? analysis.title : fallbackTitle),
        description: analysis.ok
          ? analysis.description
          : row.description
            ? { [row.locale]: row.description }
            : null,
        descriptionMachineTranslated: analysis.ok
          ? Object.keys(analysis.description ?? {}).filter((locale) => locale !== writtenIn)
          : [],
        location,
        fieldRoleId: routing?.fieldRoleId ?? null,
        needsReview: !analysis.ok || suspicious || unsure || (apart && suggested !== null),
        // Nothing vouches for it yet: no analysis, one that may have been steered, or one
        // that saw no civic issue. Merely unsure of the category is not a reason to hide.
        heldBack: !analysis.ok || suspicious || !analysis.valid,
        embedding: analysis.ok && analysis.valid ? analysis.embedding : null,
        hazards: analysis.ok && analysis.valid ? (analysis.hazards ?? []) : [],
        reportedAt: row.createdAt,
        photos: row.photos,
        events:
          analysis.ok && rejected
            ? [
                {
                  type: 'status_changed',
                  actorType: 'system',
                  fromStatus: 'reported',
                  toStatus: 'rejected',
                  data: {
                    reason: 'NOT_CIVIC',
                    confidence: analysis.confidence,
                    category: analysis.category,
                    ...(analysis.meta ? { ai: analysis.meta } : {}),
                  },
                },
              ]
            : analysis.ok
              ? [
                  {
                    type: 'classified',
                    actorType: 'system',
                    data: {
                      category: analysis.category,
                      confidence: analysis.confidence,
                      ...(analysis.hazards?.length ? { hazards: analysis.hazards } : {}),
                      ...(analysis.meta ? { ai: analysis.meta } : {}),
                      // The AI saw no civic issue but the report was not rejected: why.
                      ...(analysis.valid ? {} : { valid: false }),
                      ...(suspicious
                        ? { reason: 'INSTRUCTIONS_IN_INPUT' }
                        : analysis.valid
                          ? {}
                          : { reason: 'NOT_CIVIC' }),
                    },
                  },
                  ...(routing ? [routingEntry(routing)] : []),
                  ...(suggested
                    ? [
                        {
                          type: 'note' as const,
                          actorType: 'system' as const,
                          data: {
                            reason: 'POSSIBLE_DUPLICATE',
                            possibleDuplicateOf: suggested,
                            ...(apart ? { residentSaysDifferent: true } : {}),
                            ...(judged?.match.issueId === suggested
                              ? byTheAi(judged.match)
                              : { matchedBy: 'rule' }),
                          },
                        },
                      ]
                    : []),
                ]
              : [
                  {
                    type: 'note',
                    actorType: 'system',
                    data: { reason: 'CLASSIFICATION_FAILED', cause: analysis.reason },
                  },
                ],
      });
      return {
        result: rejected ? ('rejected' as const) : ('created' as const),
        issueId,
        municipalityId,
      };
    });
  }

  /**
   * The resident asked to follow what the report becomes. Before the report is marked
   * routed, so a crash in between is retried; adding the same address twice changes nothing.
   *
   * With FOLLOW_CONFIRM_URL set the follow waits for the address to confirm it, as one from
   * the issue page does. Returns the follower to send the confirmation email to, if any.
   */
  private async follow(row: ReportRow, outcome: PipelineOutcome): Promise<string | undefined> {
    if (!row.followEmail) return undefined;
    if (outcome.result !== 'created' && outcome.result !== 'upvoted') return undefined;
    const locale = (CORE_LOCALES as readonly string[]).includes(row.locale)
      ? (row.locale as CoreLocale)
      : DEFAULT_LOCALE;
    const follower = await addFollower(
      this.mainDb,
      this.env.MEDIA_URL_SECRET,
      {
        municipalityId: outcome.municipalityId,
        issueId: outcome.issueId,
        email: row.followEmail,
        locale,
      },
      this.env.FOLLOW_CONFIRM_URL === undefined,
    );
    return follower.confirmed ? undefined : follower.id;
  }

  /** Never throws and never hangs: a failure or a timeout becomes `{ ok: false }`. */
  async analyze(row: ReportRow): Promise<ReportAnalysis> {
    try {
      const analysis = await withTimeout(
        this.ai.analyzeReport({
          reportId: row.id,
          municipalityId: row.municipalityId as string,
          description: row.description,
          locale: row.locale,
          photoPaths: row.photos.map((photo) => photo.path),
          location: { lat: row.lat, lng: row.lng },
        }),
        { ok: false, reason: `timed out after ${CIVIC_AI_TIMEOUT_MS} ms`, mayPass: true },
      );
      if (!analysis.ok) this.logger.warn(`AI could not analyse ${row.id}: ${analysis.reason}`);
      return analysis;
    } catch (error) {
      this.logger.warn(`AI threw for ${row.id}: ${String(error)}`);
      return { ok: false, reason: 'threw' };
    }
  }

  /**
   * The AI's opinion on whether the report is one of the open issues around it, and
   * which issues it was shown. Null when there is no opinion (the service does not offer
   * the comparison, failed or timed out): duplicates are then matched by the fixed rule.
   */
  private async judgeDuplicate(
    tenantDb: MunicipalityDb,
    row: ReportRow,
    analysis: Extract<ReportAnalysis, { ok: true }>,
    except?: string,
  ): Promise<Judged | null> {
    const candidates = await findNearbyOpenIssues(tenantDb, {
      category: analysis.category,
      location: { lat: row.lat, lng: row.lng },
      limit: DUPLICATE_MAX_CANDIDATES,
      embedding: analysis.embedding,
      except,
    });
    // Nothing nearby: nothing to ask, and nothing for the fixed rule to find either.
    if (candidates.length === 0) return null;
    try {
      const match = await withTimeout(
        this.ai.matchDuplicate(
          {
            category: analysis.category,
            title: analysis.title,
            sceneDescription: analysis.sceneDescription,
            photoPaths: row.photos.map((photo) => photo.path),
          },
          candidates,
        ),
        null,
      );
      if (!match) return null;
      return {
        match,
        // "Unsure" with no confidence at all: it could not compare the report with the
        // issue it names (unusable photos). It may still have ruled out the others.
        compared: match.verdict !== 'unsure' || match.confidence > 0,
        // An issue without a photo is never compared, so the AI has no opinion on it.
        seen: new Set(
          candidates
            .filter((candidate) => candidate.photoPaths.length > 0)
            .map((candidate) => candidate.issueId),
        ),
      };
    } catch (error) {
      this.logger.warn(`AI threw comparing ${row.id} with nearby issues: ${String(error)}`);
      return null;
    }
  }

  /**
   * For an issue that already exists (`issueId`, made from this report): the open issue
   * it may be a duplicate of, as a suggestion. The AI's choice when it names one,
   * otherwise the fixed rule. Nothing is merged here.
   */
  async possibleDuplicate(
    tenantDb: MunicipalityDb,
    row: ReportRow,
    analysis: Extract<ReportAnalysis, { ok: true }>,
    issueId: string,
  ): Promise<({ possibleDuplicateOf: string } & Record<string, unknown>) | null> {
    const judged = await this.judgeDuplicate(tenantDb, row, analysis, issueId);
    if (judged?.match.issueId) {
      return { possibleDuplicateOf: judged.match.issueId, ...byTheAi(judged.match) };
    }
    const nearest = await this.byFixedRule(tenantDb, {
      category: analysis.category,
      location: { lat: row.lat, lng: row.lng },
      judged,
      except: issueId,
    });
    return nearest ? { possibleDuplicateOf: nearest, matchedBy: 'rule' } : null;
  }

  /**
   * The issue to add the report to, decided again inside the transaction.
   *
   * - The AI said "same" and was sure: that issue, if it is still open.
   * - Otherwise the fixed rule, for what the AI has no opinion on.
   */
  private async duplicateUnderLock(
    tx: MunicipalityTx,
    input: {
      category: IssueCategory;
      location: { lat: number; lng: number };
      judged: Judged | null;
      sameAs: string | null;
    },
  ): Promise<{ issueId: string; data?: Record<string, unknown> } | null> {
    if (input.sameAs && (await this.lockIfOpen(tx, input.sameAs))) {
      return {
        issueId: input.sameAs,
        data: input.judged ? byTheAi(input.judged.match) : { matchedBy: 'ai' },
      };
    }
    const nearest = await this.byFixedRule(tx, input);
    return nearest && (await this.lockIfOpen(tx, nearest))
      ? { issueId: nearest, data: { matchedBy: 'rule' } }
      : null;
  }

  /**
   * The fixed rule: the nearest open issue of the category within 150 m. It never
   * overrules the AI: an issue the AI was shown counts only when it is the one the AI
   * could not compare. An issue it was not shown is, most often, one created in the
   * meantime by a report that arrived together with this one.
   */
  private async byFixedRule(
    db: MunicipalityDb | MunicipalityTx,
    input: {
      category: IssueCategory;
      location: { lat: number; lng: number };
      judged: Judged | null;
      except?: string;
    },
  ): Promise<string | null> {
    const { category, location, judged, except } = input;
    const nearest = await findDuplicateCandidate(db, { category, location, except });
    if (!nearest || !judged?.seen.has(nearest)) return nearest;
    return !judged.compared && judged.match.issueId === nearest ? nearest : null;
  }

  /**
   * Holds the issue until the report is added to it, so staff cannot close it in between
   * and leave the report on a closed issue. False when it is closed already.
   */
  private async lockIfOpen(tx: MunicipalityTx, issueId: string): Promise<boolean> {
    const [target] = await tx
      .select({ status: municipalitySchema.issue.status })
      .from(municipalitySchema.issue)
      .where(eq(municipalitySchema.issue.id, issueId))
      .for('update');
    return target !== undefined && isOpen(target.status);
  }

  /** The team for an issue and what chose it. Null: no team, a manager assigns it. */
  async matchFieldRole(
    tenantDb: MunicipalityDb,
    analysis: Extract<ReportAnalysis, { ok: true }>,
  ): Promise<Routing | null> {
    const roles = await tenantDb
      .select()
      .from(fieldRole)
      .where(eq(fieldRole.active, true))
      .orderBy(asc(fieldRole.id));
    if (roles.length === 0) return null;
    const candidates: FieldRoleCandidate[] = roles.map((role) => ({
      id: role.id,
      name: localizedFrom(role, 'name'),
      description: localizedFrom(role, 'description'),
      categories: role.categories,
    }));
    try {
      const chosen = await withTimeout(
        this.ai.matchFieldRole(
          { category: analysis.category, title: analysis.title, description: analysis.description },
          candidates,
        ),
        null,
      );
      // Only accept an ID that is really one of this municipality's roles.
      const fieldRoleId = chosen?.fieldRoleId;
      if (!fieldRoleId || !candidates.some((role) => role.id === fieldRoleId)) return null;
      return { fieldRoleId, matchedBy: decidedBy(chosen.meta), meta: chosen.meta };
    } catch {
      return null;
    }
  }

  /** The report as the AI is shown it. Null when it no longer exists. */
  loadReport(reportId: string): Promise<ReportRow | null> {
    return this.load(reportId);
  }

  private async load(reportId: string): Promise<ReportRow | null> {
    const [row] = await this.mainDb
      .select({
        id: report.id,
        refCode: report.refCode,
        municipalityId: report.municipalityId,
        description: report.description,
        category: report.category,
        locale: report.locale,
        photos: report.photos,
        separate: report.separate,
        followEmail: report.followEmail,
        status: report.status,
        attempts: report.attempts,
        createdAt: report.createdAt,
        ...latLngOf(report.location),
      })
      .from(report)
      .where(eq(report.id, reportId))
      .limit(1);
    return row ?? null;
  }
}
