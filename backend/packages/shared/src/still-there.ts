import { z } from 'zod';
import { idSchema } from './ids.js';
import { isOpen, type IssueStatus } from './issue-status.js';
import { DAY_MS } from './time.js';

/**
 * "IS IT STILL THERE?"
 *
 * An open issue nobody confirmed for a while is due for a check: the apps ask residents
 * whether the problem is still there. Enough "no" answers flag the issue for staff.
 */
export const STILL_THERE_ANSWERS = ['yes', 'no'] as const;
export type StillThereAnswer = (typeof STILL_THERE_ANSWERS)[number];
/** A device answers once per issue in this many days. */
export const STILL_THERE_ANSWER_EVERY_DAYS = 7;
/** This many "no" answers since staff last changed the status flag the issue for review. */
export const STILL_THERE_NO_TO_FLAG = 3;
/** Followers are emailed about one issue at most once in this many days. */
export const STILL_THERE_ASK_EVERY_DAYS = 14;

/** Due: open, and neither reported nor confirmed in the last `afterDays` days. */
export function isStillThereDue(
  issue: { status: IssueStatus; reportedAt: Date; confirmedAt: Date | null },
  afterDays: number,
  now: Date = new Date(),
): boolean {
  const since = Math.max(issue.reportedAt.getTime(), issue.confirmedAt?.getTime() ?? 0);
  return isOpen(issue.status) && now.getTime() - since >= afterDays * DAY_MS;
}

export const stillThereSchema = z
  .object({
    due: z.boolean().describe('True: ask the resident whether the problem is still there.'),
    yes: z.number().int().min(0),
    no: z.number().int().min(0),
    lastAnswerAt: z.iso.datetime().nullable(),
  })
  .describe('What residents answered since staff last changed the status of the issue.');
export type StillThere = z.infer<typeof stillThereSchema>;

export const stillThereBodySchema = z.object({ answer: z.enum(STILL_THERE_ANSWERS) }).strict();
export type StillThereBody = z.infer<typeof stillThereBodySchema>;
export const stillThereResponseSchema = z.object({
  issueId: idSchema('issue'),
  counted: z.boolean().describe('False: this device already answered in the last 7 days.'),
  stillThere: stillThereSchema,
});
export type StillThereResponse = z.infer<typeof stillThereResponseSchema>;

/** The columns of an issue the answers live in, as the API returns them. */
export function toStillThere(
  row: {
    status: IssueStatus;
    reportedAt: Date;
    confirmedAt: Date | null;
    stillThereYes: number;
    stillThereNo: number;
    stillThereAnswerAt: Date | null;
  },
  afterDays: number,
): StillThere {
  return {
    due: isStillThereDue(row, afterDays),
    yes: row.stillThereYes,
    no: row.stillThereNo,
    lastAnswerAt: row.stillThereAnswerAt?.toISOString() ?? null,
  };
}
