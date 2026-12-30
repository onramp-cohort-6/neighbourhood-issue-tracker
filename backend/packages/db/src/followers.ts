import { createHash, createHmac } from 'node:crypto';
import type { CoreLocale, IssueStatus } from '@nit/shared';
import { and, eq, inArray, lt, notInArray, sql } from 'drizzle-orm';
import type { MainDb } from './client.js';
import { newId } from './ids.js';
import { issueFollower, issueIndex } from './main/schema.js';
import { IS_PUBLIC_ISSUE } from './sync/index-sync.js';

const OPEN: IssueStatus[] = ['reported', 'acknowledged', 'in_progress'];

/**
 * FOLLOWERS OF AN ISSUE (main database)
 *
 * The unsubscribe token of a follower is derived from its ID with a server secret, so the
 * worker can put the same link in every email while the database holds only a hash of it.
 */
export function followerToken(secret: string, followerId: string): string {
  return createHmac('sha256', secret).update(`follow:${followerId}`).digest('base64url');
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

/** The municipality of an issue that is public and open; null for any other issue. */
export async function openIssueMunicipality(db: MainDb, issueId: string): Promise<string | null> {
  const [row] = await db
    .select({ municipalityId: issueIndex.municipalityId })
    .from(issueIndex)
    .where(and(eq(issueIndex.issueId, issueId), IS_PUBLIC_ISSUE, inArray(issueIndex.status, OPEN)))
    .limit(1);
  return row?.municipalityId ?? null;
}

/** Adds a follower. An address that already follows the issue stays as it is. */
export async function addFollower(
  db: MainDb,
  secret: string,
  input: { municipalityId: string; issueId: string; email: string; locale: CoreLocale },
): Promise<void> {
  const id = newId('follower');
  await db
    .insert(issueFollower)
    .values({ id, ...input, tokenHash: hashToken(followerToken(secret, id)) })
    .onConflictDoNothing({ target: [issueFollower.issueId, issueFollower.email] });
}

/** Removes the one follow an unsubscribe token belongs to, if there is one. */
export async function removeFollowerByToken(db: MainDb, token: string): Promise<void> {
  await db.delete(issueFollower).where(eq(issueFollower.tokenHash, hashToken(token)));
}

/** The followers of an issue not yet emailed about the change `changeId`. */
export function followersToNotify(db: MainDb, issueId: string, changeId: number) {
  return db
    .select({ id: issueFollower.id, email: issueFollower.email, locale: issueFollower.locale })
    .from(issueFollower)
    .where(and(eq(issueFollower.issueId, issueId), lt(issueFollower.notifiedChange, changeId)))
    .orderBy(issueFollower.id);
}

/**
 * Records that a follower was emailed about a change. The hash is written again from the
 * token just sent, so the newest email's link works even after the secret was replaced.
 */
export async function markNotified(db: MainDb, id: string, token: string, changeId: number) {
  const done = { notifiedChange: changeId, tokenHash: hashToken(token) };
  await db.update(issueFollower).set(done).where(eq(issueFollower.id, id));
}

/**
 * Followers of an issue merged into another keep following: they move to the issue that
 * stays open, unless their address already follows it. Returns how many moved.
 */
export async function moveFollowers(db: MainDb, fromIssueId: string, toIssueId: string) {
  return db.transaction(async (tx) => {
    const moved = await tx
      .update(issueFollower)
      .set({ issueId: toIssueId })
      .where(
        and(
          eq(issueFollower.issueId, fromIssueId),
          sql`not exists (select 1 from issue_follower kept where kept.issue_id = ${toIssueId} and kept.email = issue_follower.email)`,
        ),
      );
    await tx.delete(issueFollower).where(eq(issueFollower.issueId, fromIssueId));
    return moved.rowCount ?? 0;
  });
}

export async function removeFollowersOf(db: MainDb, issueId: string): Promise<number> {
  const result = await db.delete(issueFollower).where(eq(issueFollower.issueId, issueId));
  return result.rowCount ?? 0;
}

/** The daily cleanup: followers of an issue no longer open and unchanged since `before`. */
export async function deleteStaleFollowers(db: MainDb, before: Date): Promise<number> {
  const result = await db
    .delete(issueFollower)
    .where(
      sql`exists (select 1 from ${issueIndex} where ${and(
        eq(issueIndex.issueId, issueFollower.issueId),
        notInArray(issueIndex.status, OPEN),
        lt(issueIndex.updatedAt, before),
      )})`,
    );
  return result.rowCount ?? 0;
}

/** Every follower of the issues of one municipality, for the weekly "still there?" email. */
export function followersIn(db: MainDb, municipalityId: string) {
  return db
    .select({
      id: issueFollower.id,
      issueId: issueFollower.issueId,
      email: issueFollower.email,
      locale: issueFollower.locale,
    })
    .from(issueFollower)
    .where(eq(issueFollower.municipalityId, municipalityId));
}
