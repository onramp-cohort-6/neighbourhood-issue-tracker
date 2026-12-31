import { Processor } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import {
  TenantDbProvider,
  claimIssuesToAsk,
  eq,
  followerToken,
  followersIn,
  followersToNotify,
  localizedFrom,
  markNotified,
  moveFollowers,
  municipalitySchema,
  rememberToken,
  removeFollowersOf,
  unconfirmedFollower,
  type MainDb,
} from '@nit/db';
import { Mailer } from '@nit/mail';
import { QUEUES, endsFollowing, type JobPayload } from '@nit/shared';
import { ENV, type Env } from '../config/env.js';
import { MAIN_DB } from '../infra/infra.module.js';
import { JobProcessor } from '../jobs/job-processor.js';
import { MunicipalitiesRepository } from '../municipalities/municipalities.repository.js';
import {
  confirmEmail,
  statusEmail,
  stillThereEmail,
  type FollowedIssue,
} from '../notifications/follower-emails.js';

const { issue } = municipalitySchema;

/**
 * Emails the followers of an issue about one status change (a job from the outbox).
 * Safe to run twice: a follower who was emailed about this change (or a later one) is
 * skipped, so a retry after a failed send reaches only those still waiting. An address is
 * never written to the log.
 *
 * The weekly sweep asks the followers of old open issues whether the problem is still
 * there: an issue is marked as asked before its emails go out, so it is asked about at most
 * once in 14 days, and an email that fails is not sent again. Like a status email, it writes
 * the hash of the token it carried.
 *
 * A confirmation job emails one address the link that confirms its follow. Until that link
 * is opened, neither of the emails above goes to the address.
 */
@Processor(QUEUES.notifications)
export class NotificationsProcessor extends JobProcessor<typeof QUEUES.notifications> {
  constructor(
    @Inject(MAIN_DB) private readonly mainDb: MainDb,
    @Inject(TenantDbProvider) private readonly tenants: TenantDbProvider,
    @Inject(Mailer) private readonly mailer: Mailer,
    @Inject(ENV)
    private readonly env: Pick<
      Env,
      | 'PUBLIC_ISSUE_URL'
      | 'UNSUBSCRIBE_URL'
      | 'FOLLOW_CONFIRM_URL'
      | 'MEDIA_URL_SECRET'
      | 'STILL_THERE_AFTER_DAYS'
    >,
    @Inject(MunicipalitiesRepository) private readonly municipalities: MunicipalitiesRepository,
  ) {
    super(QUEUES.notifications);
  }

  /**
   * `removed`: followers deleted because the issue is closed for good. `moved`: followers
   * of a merged issue who now follow the one that is kept.
   */
  async handle(
    notice: JobPayload<typeof QUEUES.notifications>,
  ): Promise<{ sent: number; removed?: number; moved?: number; notSent?: number }> {
    if ('sweep' in notice) return this.askFollowers();
    if ('confirmFollower' in notice) return this.askToConfirm(notice.confirmFollower);
    const followers = await followersToNotify(this.mainDb, notice.issueId, notice.changeId);
    if (followers.length > 0) {
      const followed = await this.followedIssue(notice.municipalityId, notice.issueId);
      // The issue left this municipality (a transfer): its next change comes from the other.
      if (!followed) return { sent: 0, removed: 0 };
      const links = {
        issueUrl: this.env.PUBLIC_ISSUE_URL,
        unsubscribeUrl: this.env.UNSUBSCRIBE_URL,
      };
      let failed = 0;
      for (const follower of followers) {
        const token = followerToken(this.env.MEDIA_URL_SECRET, follower.id);
        const to = { email: follower.email, locale: follower.locale, token };
        try {
          const email = statusEmail(to, followed, notice.status, links, notice.mergedInto);
          await this.mailer.send(email);
          await markNotified(this.mainDb, follower.id, token, notice.changeId);
        } catch (error) {
          failed += 1;
          this.logger.warn(`Follower ${follower.id} not emailed: ${String(error)}`);
        }
      }
      // The job is tried again for those who got nothing; nobody is deleted before that.
      if (failed > 0) {
        // Those told that they follow the kept issue now do: one address that never takes
        // an email must not cost the others its news.
        if (notice.status === 'duplicate' && notice.mergedInto) {
          const { issueId, mergedInto, changeId } = notice;
          await moveFollowers(this.mainDb, issueId, mergedInto, changeId);
        }
        throw new Error(`${failed} of ${followers.length} emails not sent`);
      }
    }
    // Also when nobody was left to email: the emails may have gone out in a run that died
    // before this step, and an address that never confirmed got none.
    if (notice.status === 'duplicate' && notice.mergedInto) {
      const result = await moveFollowers(this.mainDb, notice.issueId, notice.mergedInto);
      return { sent: followers.length, ...result };
    }
    const removed = endsFollowing(notice.status)
      ? await removeFollowersOf(this.mainDb, notice.issueId)
      : 0;
    return { sent: followers.length, removed };
  }

  private async followedIssue(
    municipalityId: string,
    issueId: string,
  ): Promise<FollowedIssue | undefined> {
    const db = await this.tenants.forMunicipality(municipalityId);
    const [row] = await db.select().from(issue).where(eq(issue.id, issueId)).limit(1);
    return row && { issueId: row.id, refCode: row.refCode, title: localizedFrom(row, 'title') };
  }

  /**
   * The confirmation email of one follow. Nothing is sent for a follow that was confirmed
   * or ended meanwhile; a failed send fails the job, which is then tried again.
   */
  private async askToConfirm(followerId: string): Promise<{ sent: number }> {
    const follower = await unconfirmedFollower(this.mainDb, followerId);
    if (!follower) return { sent: 0 };
    const followed = await this.followedIssue(follower.municipalityId, follower.issueId);
    if (!followed) return { sent: 0 };
    const confirmUrl = this.env.FOLLOW_CONFIRM_URL;
    if (!confirmUrl) throw new Error('FOLLOW_CONFIRM_URL is not set: the API has it, set the same');
    const token = followerToken(this.env.MEDIA_URL_SECRET, follower.id);
    const to = { email: follower.email, locale: follower.locale, token };
    await this.mailer.send(confirmEmail(to, followed, confirmUrl));
    await rememberToken(this.mainDb, follower.id, token);
    return { sent: 1 };
  }

  /** The weekly sweep, in every active municipality. */
  private async askFollowers(): Promise<{ sent: number; notSent: number }> {
    const links = { issueUrl: this.env.PUBLIC_ISSUE_URL, unsubscribeUrl: this.env.UNSUBSCRIBE_URL };
    const total = { sent: 0, notSent: 0 };
    await this.municipalities.forEachActive(async (db, municipalityId) => {
      const followers = await followersIn(this.mainDb, municipalityId);
      const followed = [...new Set(followers.map((follower) => follower.issueId))];
      const due = await claimIssuesToAsk(db, followed, this.env.STILL_THERE_AFTER_DAYS);
      for (const follower of followers) {
        const about = due.find((row) => row.issueId === follower.issueId);
        if (!about) continue;
        const token = followerToken(this.env.MEDIA_URL_SECRET, follower.id);
        const to = { email: follower.email, locale: follower.locale, token };
        const sent = await this.mailer.send(stillThereEmail(to, about, links)).then(
          () => true,
          () => false,
        );
        total[sent ? 'sent' : 'notSent'] += 1;
        if (sent) await rememberToken(this.mainDb, follower.id, token);
      }
    });
    return total;
  }
}
