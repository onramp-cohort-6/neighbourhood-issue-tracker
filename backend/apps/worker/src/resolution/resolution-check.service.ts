import { Inject, Injectable } from '@nestjs/common';
import {
  TenantDbProvider,
  asc,
  eq,
  localizedFrom,
  municipalitySchema,
  recordIssueChange,
} from '@nit/db';
import type { CivicAI, ResolutionVerdict } from '@nit/shared';
import { CIVIC_AI } from '../ai/fake-civic-ai.js';

const { issue, issueMedia } = municipalitySchema;

/**
 * After staff resolve an issue: asks the AI whether the photos of the fix show the
 * reported problem fixed, and writes its answer to the issue's history.
 *
 * An opinion for the manager, nothing more: the issue stays resolved whatever the answer,
 * and no answer (no AI, a failure) simply leaves no entry.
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

    const media = await db
      .select({ kind: issueMedia.kind, path: issueMedia.path })
      .from(issueMedia)
      .where(eq(issueMedia.issueId, row.id))
      // Oldest first: an issue resolved twice is judged on the photos of the last fix.
      .orderBy(asc(issueMedia.kind), asc(issueMedia.createdAt));
    const paths = (kind: 'report' | 'resolution') =>
      media.filter((photo) => photo.kind === kind).map((photo) => photo.path);

    const opinion = await this.ai.verifyResolution({
      category: row.category,
      title: localizedFrom(row, 'title'),
      beforePhotoPaths: paths('report'),
      afterPhotoPaths: paths('resolution').slice(-3),
    });
    if (!opinion) return null;

    const written = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ status: issue.status })
        .from(issue)
        .where(eq(issue.id, row.id))
        .for('update')
        .limit(1);
      if (current?.status !== 'resolved') return false;
      await recordIssueChange(tx, row.id, [
        {
          type: 'note',
          actorType: 'system',
          data: { reason: 'RESOLUTION_CHECK', ...opinion },
        },
      ]);
      return true;
    });
    return written ? opinion.verdict : null;
  }
}
