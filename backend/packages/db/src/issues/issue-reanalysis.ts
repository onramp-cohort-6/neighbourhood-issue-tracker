import {
  REANALYSIS_MAX_AGE_DAYS,
  REANALYSIS_MAX_TRIES,
  type IssueCategory,
  type IssueEmbedding,
  type IssueSeverity,
  type LocalizedText,
} from '@nit/shared';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import type { MunicipalityDb } from '../client.js';
import { toLocalizedColumns } from '../localized.js';
import { issue, issueEvent, issueReport } from '../municipality/schema.js';
import {
  recordIssueChange,
  storableEmbedding,
  type MunicipalityTx,
  type NewIssueEvent,
} from './issue-writes.js';

/**
 * ISSUES THE AI COULD NOT ANALYSE AT INTAKE
 *
 * Such an issue is created as `other`, flagged, with a `CLASSIFICATION_FAILED` entry in
 * its history. The worker asks the AI again every hour (see ReanalysisService). These
 * are the queries of that sweep.
 */

/** The entry of the failed analysis: `tries` in its data counts the later failures. */
const tries = sql<number>`coalesce((${issueEvent.data}->>'tries')::int, 0)`;

export interface IssueToAnalyseAgain {
  issueId: string;
  /** As read: the answer is written only if the issue still has it. */
  version: number;
  fieldRoleId: string | null;
  /** The report the issue was made from. */
  reportId: string;
  /** The history entry of the failed analysis. */
  noteId: number;
}

/**
 * Issues still waiting for an analysis, oldest first: `reported` and flagged, not older
 * than a week, the analysis failed and never succeeded since, no staff member has acted
 * on it, and its own failures are not used up.
 */
export function findIssuesToAnalyseAgain(
  db: MunicipalityDb,
  limit: number,
): Promise<IssueToAnalyseAgain[]> {
  return db
    .select({
      issueId: issue.id,
      version: issue.version,
      fieldRoleId: issue.fieldRoleId,
      reportId: issueReport.reportId,
      noteId: issueEvent.id,
    })
    .from(issue)
    .innerJoin(issueReport, and(eq(issueReport.issueId, issue.id), eq(issueReport.original, true)))
    .innerJoin(
      issueEvent,
      and(
        eq(issueEvent.issueId, issue.id),
        sql`${issueEvent.data}->>'reason' = 'CLASSIFICATION_FAILED'`,
      ),
    )
    .where(
      and(
        eq(issue.status, 'reported'),
        eq(issue.needsReview, true),
        gte(issue.reportedAt, sql`now() - make_interval(days => ${REANALYSIS_MAX_AGE_DAYS})`),
        sql`${tries} < ${REANALYSIS_MAX_TRIES}`,
        // Analysed since, or a person has acted: theirs now.
        sql`not exists (
          select 1 from issue_event later
          where later.issue_id = ${issue.id}
            and (later.type = 'classified' or later.actor_type = 'staff')
        )`,
      ),
    )
    .orderBy(asc(issue.reportedAt), asc(issue.id))
    .limit(limit);
}

/** One more failure of the issue's own, with its reason, on the entry of the first. */
export async function countAnalysisTry(
  db: MunicipalityDb,
  noteId: number,
  cause: string,
): Promise<void> {
  await db
    .update(issueEvent)
    .set({
      data: sql`${issueEvent.data} || jsonb_build_object('tries', ${tries} + 1, 'cause', ${cause}::text)`,
    })
    .where(eq(issueEvent.id, noteId));
}

export interface LateAnalysis {
  issueId: string;
  version: number;
  category: IssueCategory;
  severity: IssueSeverity;
  title: LocalizedText;
  titleMachineTranslated: readonly string[];
  /** Null: the description is left as it is. */
  description: LocalizedText | null;
  descriptionMachineTranslated: readonly string[];
  hazards: readonly string[];
  embedding: IssueEmbedding | null;
  /** Null: the team is left as it is. */
  fieldRoleId: string | null;
  needsReview: boolean;
  /** False: the AI has checked it now, and residents may see it. */
  heldBack: boolean;
  events: readonly NewIssueEvent[];
}

/**
 * Writes a late analysis on its issue, with its history entries and outbox row. Only if
 * nobody changed the issue since it was read: false means a person got there first, and
 * nothing was written.
 */
export async function applyLateAnalysis(tx: MunicipalityTx, input: LateAnalysis): Promise<boolean> {
  const title = toLocalizedColumns(input.title);
  const description = input.description ? toLocalizedColumns(input.description) : null;
  const embedding = storableEmbedding(input.embedding);
  const updated = await tx
    .update(issue)
    .set({
      category: input.category,
      severity: input.severity,
      titleEn: title.en,
      titleAr: title.ar,
      titleFr: title.fr,
      titleI18n: title.i18n,
      titleMt: [...input.titleMachineTranslated],
      ...(description
        ? {
            descriptionEn: description.en,
            descriptionAr: description.ar,
            descriptionFr: description.fr,
            descriptionI18n: description.i18n,
            descriptionMt: [...input.descriptionMachineTranslated],
          }
        : {}),
      hazards: [...input.hazards],
      embedding: embedding ? [...embedding.vector] : null,
      embeddingModel: embedding?.model ?? null,
      ...(input.fieldRoleId ? { fieldRoleId: input.fieldRoleId } : {}),
      needsReview: input.needsReview,
      heldBack: input.heldBack,
      version: sql`${issue.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(issue.id, input.issueId), eq(issue.version, input.version)))
    .returning({ id: issue.id });
  if (updated.length === 0) return false;
  await recordIssueChange(tx, input.issueId, input.events);
  return true;
}
