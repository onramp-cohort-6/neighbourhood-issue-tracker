import { createHash, createHmac } from 'node:crypto';
import type { CoreLocale, IssueStatus } from '@nit/shared';
import { and, eq, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import type { MainDb } from './client.js';
import { newId } from './ids.js';
import { issueFollower, issueIndex } from './main/schema.js';
import { IS_PUBLIC_ISSUE } from './sync/index-sync.js';

const OPEN: IssueStatus[] = ['reported', 'acknowledged', 'in_progress'];

/**
 * FOLLOWERS OF AN ISSUE (main database)
 *
 * The token of a follower is derived from its ID with a server secret, so the worker can put
 * the same link in every email while the database holds only a hash of it. The same token
 * confirms the follow (when a confirmation is asked for) and ends it.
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

/**
 * Adds a follower: `confirmed` at once, or waiting for the address to confirm. An address
 * that already follows the issue keeps its language and its confirmation; one that was
 * waiting counts from now if `confirmed`. Returns the follow the address now has.
 */
export async function addFollower(
  db: MainDb,
  secret: string,
  input: { municipalityId: string; issueId: string; email: string; locale: CoreLocale },
  confirmed = true,
): Promise<{ id: string; confirmed: boolean }> {
  const id = newId('follower');
  const tokenHash = hashToken(followerToken(secret, id));
  const [row] = await db
    .insert(issueFollower)
    .values({ id, ...input, tokenHash, confirmedAt: confirmed ? new Date() : null })
    .onConflictDoUpdate({
      target: [issueFollower.issueId, issueFollower.email],
      set: { confirmedAt: sql`coalesce(${issueFollower.confirmedAt}, excluded.confirmed_at)` },
    })
    .returning({ id: issueFollower.id, confirmedAt: issueFollower.confirmedAt });
  return { id: row!.id, confirmed: row!.confirmedAt !== null };
}

/** Removes the one follow an unsubscribe token belongs to, if there is one. */
export async function removeFollowerByToken(db: MainDb, token: string): Promise<void> {
  await db.delete(issueFollower).where(eq(issueFollower.tokenHash, hashToken(token)));
}

/** Confirms the one follow a token belongs to, if it waits for that. */
export async function confirmFollowerByToken(db: MainDb, token: string): Promise<void> {
  await db
    .update(issueFollower)
    .set({ confirmedAt: new Date() })
    .where(and(eq(issueFollower.tokenHash, hashToken(token)), isNull(issueFollower.confirmedAt)));
}

/** A follower that still waits for its confirmation; undefined once confirmed or gone. */
export async function unconfirmedFollower(db: MainDb, id: string) {
  const [row] = await db
    .select({
      id: issueFollower.id,
      municipalityId: issueFollower.municipalityId,
      issueId: issueFollower.issueId,
      email: issueFollower.email,
      locale: issueFollower.locale,
    })
    .from(issueFollower)
    .where(and(eq(issueFollower.id, id), isNull(issueFollower.confirmedAt)))
    .limit(1);
  return row;
}

/** The confirmed followers of an issue not yet emailed about the change `changeId`. */
export function followersToNotify(db: MainDb, issueId: string, changeId: number) {
  return db
    .select({ id: issueFollower.id, email: issueFollower.email, locale: issueFollower.locale })
    .from(issueFollower)
    .where(
      and(
        eq(issueFollower.issueId, issueId),
        isNotNull(issueFollower.confirmedAt),
        lt(issueFollower.notifiedChange, changeId),
      ),
    )
    .orderBy(issueFollower.id);
}

/**
 * Records that a follower was emailed about a change. The hash is written again from the
 * token just sent, so the newest email's link works even after the secret was replaced.
 * A job about an older change that ends later does not undo the record of a newer one.
 */
export async function markNotified(db: MainDb, id: string, token: string, changeId: number) {
  const done = {
    notifiedChange: sql`greatest(${issueFollower.notifiedChange}, ${changeId})`,
    tokenHash: hashToken(token),
  };
  await db.update(issueFollower).set(done).where(eq(issueFollower.id, id));
}

/**
 * Writes the hash of the token an email just carried, when that email is not about a
 * change (the weekly question, a confirmation): its link works even after the secret was
 * replaced.
 */
export async function rememberToken(db: MainDb, id: string, token: string): Promise<void> {
  await db
    .update(issueFollower)
    .set({ tokenHash: hashToken(token) })
    .where(eq(issueFollower.id, id));
}

export async function removeFollowersOf(db: MainDb, issueId: string): Promise<number> {
  const result = await db.delete(issueFollower).where(eq(issueFollower.issueId, issueId));
  return result.rowCount ?? 0;
}

/**
 * After a merge: the followers of the merged issue follow the kept one, which is in the same
 * municipality. An address that followed both keeps its follow of the kept issue, which
 * counts as confirmed if either was. Returns how many moved and how many were dropped as
 * already there.
 *
 * `exceptWaitingFor`: leave behind the followers not yet emailed about that change, who
 * must still be found by the next try of the job.
 */
export async function moveFollowers(
  db: MainDb,
  fromIssueId: string,
  toIssueId: string,
  exceptWaitingFor?: number,
): Promise<{ moved: number; removed: number }> {
  const leaving = and(
    eq(issueFollower.issueId, fromIssueId),
    exceptWaitingFor === undefined
      ? undefined
      : or(isNull(issueFollower.confirmedAt), gte(issueFollower.notifiedChange, exceptWaitingFor)),
  );
  return db.transaction(async (tx) => {
    const confirmed = await tx
      .select({ email: issueFollower.email })
      .from(issueFollower)
      .where(and(leaving, isNotNull(issueFollower.confirmedAt)));
    if (confirmed.length > 0) {
      await tx
        .update(issueFollower)
        .set({ confirmedAt: sql`now()` })
        .where(
          and(
            eq(issueFollower.issueId, toIssueId),
            isNull(issueFollower.confirmedAt),
            inArray(
              issueFollower.email,
              confirmed.map((row) => row.email),
            ),
          ),
        );
    }
    const moved = await tx
      .update(issueFollower)
      .set({ issueId: toIssueId })
      .where(
        and(
          leaving,
          sql`${issueFollower.email} not in (select email from issue_follower where issue_id = ${toIssueId})`,
        ),
      );
    const removed = await tx.delete(issueFollower).where(leaving);
    return { moved: moved.rowCount ?? 0, removed: removed.rowCount ?? 0 };
  });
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

/** The daily cleanup: addresses added before `before` that never confirmed the follow. */
export async function deleteUnconfirmedFollowers(db: MainDb, before: Date): Promise<number> {
  const result = await db
    .delete(issueFollower)
    .where(and(isNull(issueFollower.confirmedAt), lt(issueFollower.createdAt, before)));
  return result.rowCount ?? 0;
}

/** Every confirmed follower in one municipality, for the weekly "still there?" email. */
export function followersIn(db: MainDb, municipalityId: string) {
  return db
    .select({
      id: issueFollower.id,
      issueId: issueFollower.issueId,
      email: issueFollower.email,
      locale: issueFollower.locale,
    })
    .from(issueFollower)
    .where(
      and(eq(issueFollower.municipalityId, municipalityId), isNotNull(issueFollower.confirmedAt)),
    );
}
