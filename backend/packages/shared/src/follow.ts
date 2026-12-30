import { z } from 'zod';
import type { IssueStatus } from './issue-status.js';
import { CORE_LOCALES, DEFAULT_LOCALE } from './locale.js';

/**
 * FOLLOWING AN ISSUE BY EMAIL: a resident leaves an address on an issue and is emailed when
 * its status changes. The address is personal data: never logged, never returned by a
 * route, deleted once the issue is closed.
 */

/** Status changes a follower is told about: every status but the first, `reported`. */
export const NOTIFIED_STATUSES = [
  'acknowledged',
  'in_progress',
  'resolved',
  'rejected',
  'duplicate',
  'cant_fix',
] as const satisfies readonly IssueStatus[];
export type NotifiedStatus = (typeof NOTIFIED_STATUSES)[number];

export function isNotifiedStatus(status: IssueStatus | null | undefined): status is NotifiedStatus {
  return (NOTIFIED_STATUSES as readonly unknown[]).includes(status);
}

/** Closed for good: nothing can come after, so the followers go once the email is out. */
export function endsFollowing(status: IssueStatus): boolean {
  return status === 'rejected' || status === 'duplicate' || status === 'cant_fix';
}

/** Follow requests one device may send in 24 hours. */
export const FOLLOWS_PER_DAY = 20;

export const followEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254))
  .meta({ description: 'Where status updates are sent.', example: 'resident@example.org' });

export const followBodySchema = z
  .object({
    email: followEmailSchema,
    locale: z.enum(CORE_LOCALES).default(DEFAULT_LOCALE).describe('The language of the emails.'),
  })
  .strict();
export type FollowBody = z.output<typeof followBodySchema>;

/** Always true: the answer never says whether the address was new. */
export const followAcceptedSchema = z.object({ accepted: z.literal(true) });

/** The token of an unsubscribe link: 43 characters of base64url. */
export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const unsubscribeBodySchema = z
  .object({
    token: z.string().regex(UNSUBSCRIBE_TOKEN_PATTERN).describe('From the unsubscribe link.'),
  })
  .strict();

/** Always true, also for a token that was used before. */
export const unsubscribedSchema = z.object({ unsubscribed: z.literal(true) });
