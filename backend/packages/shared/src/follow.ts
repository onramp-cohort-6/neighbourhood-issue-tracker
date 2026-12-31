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

/**
 * Confirmation emails one address may get in 24 hours, whatever the issue and the device:
 * a confirmation is itself an email to somebody who may not have asked for it.
 */
export const FOLLOW_CONFIRMATIONS_PER_ADDRESS_PER_DAY = 3;

/** The answer never says whether the address was new, or whether it has confirmed. */
export const followAcceptedSchema = z.object({
  accepted: z.literal(true),
  confirmationNeeded: z
    .boolean()
    .describe(
      'True while this deployment asks every address to confirm: the address gets an email with a link, and no update before the link is opened. The same for every address.',
    ),
});

/** The token of an unsubscribe link, and of a confirmation link: 43 characters of base64url. */
export const UNSUBSCRIBE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const unsubscribeBodySchema = z
  .object({
    token: z.string().regex(UNSUBSCRIBE_TOKEN_PATTERN).describe('From the unsubscribe link.'),
  })
  .strict();

/** Always true, also for a token that was used before. */
export const unsubscribedSchema = z.object({ unsubscribed: z.literal(true) });

export const confirmFollowBodySchema = z
  .object({
    token: z.string().regex(UNSUBSCRIBE_TOKEN_PATTERN).describe('From the confirmation link.'),
  })
  .strict();

/** Always true, also for a token that was used before or never issued. */
export const followConfirmedSchema = z.object({ confirmed: z.literal(true) });
