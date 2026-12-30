import { Inject, Injectable } from '@nestjs/common';
import {
  TenantDbProvider,
  and,
  asc,
  desc,
  eq,
  gt,
  localizedFrom,
  municipalitySchema,
  recordIssueChange,
  sql,
  type MunicipalityDb,
  type MunicipalityTx,
} from '@nit/db';
import type { CivicAI, ResolutionVerdict } from '@nit/shared';
import { CIVIC_AI } from '../ai/fake-civic-ai.js';

const { issue, issueEvent, issueMedia } = municipalitySchema;

/** The contract takes three photo links at most per side. */
const PHOTOS_PER_SIDE = 3;

/**
 * After staff resolve an issue: asks the AI whether the photos of the fix show the
 * reported problem fixed, and writes its answer to the issue's history.
 *
 * An opinion for the manager, nothing more: the issue stays resolved whatever the answer,
 * and no answer (no AI, a failure, photos nobody could look at) simply leaves no entry.
 *
 * Safe to run twice: one fix gets one opinion.
 */
@Injectable()
export class ResolutionCheckService {
  constructor(
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(CIVIC_AI) private readonly ai: CivicAI,
  ) {}

  /** The verdict written to the issue, or null when nothing was written. */
  async check(municipalityId: string, issueId: string): Promise<ResolutionVerdict | null> {
    const db = await this.tenants.forMunicipality(municipalityId, ['active', 'onboarding']);
    const [row] = await db.select().from(issue).where(eq(issue.id, issueId)).limit(1);
    // Reopened (or gone) since the job was queued: there is no fix to look at any more.
    if (!row || row.status !== 'resolved') return null;

    const [fix] = await db
      .select({ id: issueEvent.id, data: issueEvent.data })
      .from(issueEvent)
      .where(and(eq(issueEvent.issueId, row.id), eq(issueEvent.toStatus, 'resolved')))
      .orderBy(desc(issueEvent.id))
      .limit(1);
    const fixEventId = fix?.id ?? 0;
    if (await this.hasOpinion(db, row.id, fixEventId)) return null;

    const media = await db
      .select({ kind: issueMedia.kind, path: issueMedia.path })
      .from(issueMedia)
      .where(eq(issueMedia.issueId, row.id))
      .orderBy(asc(issueMedia.createdAt), asc(issueMedia.id));
    const paths = (kind: 'report' | 'resolution') =>
      media.filter((photo) => photo.kind === kind).map((photo) => photo.path);
    // An issue resolved twice keeps the photos of both fixes. Only the last ones count, and
    // the history says how many came with it.
    const photosOfFix = Number(fix?.data.photos) || PHOTOS_PER_SIDE;

    const opinion = await this.ai.verifyResolution({
      category: row.category,
      title: localizedFrom(row, 'title'),
      beforePhotoPaths: paths('report'),
      afterPhotoPaths: paths('resolution').slice(-Math.min(photosOfFix, PHOTOS_PER_SIDE)),
    });
    // "Cannot tell" with no confidence at all: nobody looked (no model, unusable photos).
    if (!opinion || (opinion.verdict === 'cannot_tell' && opinion.confidence === 0)) return null;

    const written = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ status: issue.status, resolvedAt: issue.resolvedAt })
        .from(issue)
        .where(eq(issue.id, row.id))
        .for('update')
        .limit(1);
      if (current?.status !== 'resolved') return false;
      // Reopened and resolved again while the AI was looking: this is an opinion on the old
      // fix, and the new one has a job of its own.
      if (current.resolvedAt?.getTime() !== row.resolvedAt?.getTime()) return false;
      if (await this.hasOpinion(tx, row.id, fixEventId)) return false;
      await recordIssueChange(tx, row.id, [
        {
          type: 'note',
          actorType: 'system',
          data: {
            reason: 'RESOLUTION_CHECK',
            verdict: opinion.verdict,
            confidence: opinion.confidence,
            ...(opinion.meta ? { ai: opinion.meta } : {}),
          },
        },
      ]);
      return true;
    });
    return written ? opinion.verdict : null;
  }

  /** Whether an opinion was written after the given entry, the one that resolved the issue. */
  private async hasOpinion(
    db: MunicipalityDb | MunicipalityTx,
    issueId: string,
    afterEventId: number,
  ): Promise<boolean> {
    const [opinion] = await db
      .select({ id: issueEvent.id })
      .from(issueEvent)
      .where(
        and(
          eq(issueEvent.issueId, issueId),
          gt(issueEvent.id, afterEventId),
          sql`${issueEvent.data}->>'reason' = 'RESOLUTION_CHECK'`,
        ),
      )
      .limit(1);
    return opinion !== undefined;
  }
}
