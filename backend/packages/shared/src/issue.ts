import { z } from 'zod';
import { HAZARDS } from './hazards.js';
import { REF_CODE_PATTERN, idSchema } from './ids.js';
import { ISSUE_STATUSES, allowedTransitions, type IssueStatus } from './issue-status.js';
import { localizedTextSchema, type CoreLocale } from './locale.js';
import { csvOf, pageQueryShape, searchQuery } from './pagination.js';
import { PRIORITY_REASON_CODES } from './priority.js';
import { RESOLUTION_VERDICTS } from './resolution.js';
import type { TenantScopedRole } from './roles.js';
import { stillThereSchema } from './still-there.js';

/**
 * ISSUES
 *
 * Categories and severities are codes; the frontend translates them. The AI picks
 * both when a report comes in, and staff can correct them.
 */
export const ISSUE_CATEGORIES = [
  'pothole',
  'road_damage',
  'streetlight',
  'garbage',
  'water_leak',
  'sewage',
  'sidewalk',
  'traffic_sign',
  'fallen_tree',
  'graffiti',
  'stray_animals',
  'other',
] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const ISSUE_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type IssueSeverity = (typeof ISSUE_SEVERITIES)[number];

/** Severities that make an open issue urgent on the dashboards. */
export const URGENT_SEVERITIES = ['high', 'critical'] as const;

/** What an entry in an issue's history records. */
export const ISSUE_EVENT_TYPES = [
  'created',
  'status_changed',
  'assigned',
  'upvoted',
  'classified',
  'edited',
  'note',
] as const;
export type IssueEventType = (typeof ISSUE_EVENT_TYPES)[number];

export const ACTOR_TYPES = ['system', 'staff', 'resident'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

/**
 * Why the system made a history entry. The apps show their own text for each code, in
 * the reader's language; the backend never stores text of its own in the history.
 */
export const ISSUE_EVENT_REASONS = [
  'NOT_CIVIC',
  'CLASSIFICATION_FAILED',
  'INSTRUCTIONS_IN_INPUT',
  'POSSIBLE_DUPLICATE',
  'RESOLUTION_CHECK',
  'TRANSFERRED',
  'RESIDENTS_SAY_GONE',
] as const;
export type IssueEventReason = (typeof ISSUE_EVENT_REASONS)[number];

export function isIssueEventReason(value: unknown): value is IssueEventReason {
  return (ISSUE_EVENT_REASONS as readonly unknown[]).includes(value);
}

/**
 * Title of an issue the AI could not classify, until staff or the translation fills a
 * real one. One per core language: a new core language must add its own here.
 */
export const UNCLASSIFIED_TITLE: Record<CoreLocale, (refCode: string) => string> = {
  en: (refCode) => `Report ${refCode}`,
  ar: (refCode) => `بلاغ ${refCode}`,
  fr: (refCode) => `Signalement ${refCode}`,
};

/** Reports of the same category this close together, and this recent, are one issue. */
export const DUPLICATE_RADIUS_METERS = 150;
export const DUPLICATE_WINDOW_DAYS = 30;
/** Open issues near a new report that the AI is asked to compare it with, at most. */
export const DUPLICATE_MAX_CANDIDATES = 5;
/**
 * The AI saying "same issue" adds the report as a +1 only at this confidence or above.
 * Below it, the report becomes its own issue with a suggestion for staff.
 */
export const DUPLICATE_AUTO_CONFIDENCE = 0.8;
/**
 * Length of the vector stored with an issue for the duplicate check: the AI service's
 * `EMBEDDING_DIMENSIONS` default. A vector of another length is not stored.
 */
export const EMBEDDING_DIMENSIONS = 1024;

const refCode = z
  .string()
  .regex(REF_CODE_PATTERN)
  .meta({ description: 'Short code to quote on the phone.', example: '7K3Q-9XPA' });

const location = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/** One row of an issue list. */
export const issueSummarySchema = z.object({
  id: idSchema('issue'),
  refCode,
  status: z.enum(ISSUE_STATUSES),
  category: z.enum(ISSUE_CATEGORIES),
  severity: z.enum(ISSUE_SEVERITIES),
  title: localizedTextSchema.describe('Short title by language, written by the AI.'),
  location,
  upvoteCount: z.number().int().describe('Residents who reported the same thing after the first.'),
  priorityScore: z
    .number()
    .int()
    .min(0)
    .max(100)
    .describe(
      'Which issue to look at first: 100 is the most urgent. Sort by it with `sort=priority`.',
    ),
  fieldRoleId: idSchema('fieldRole').nullable().describe('The role the issue is routed to.'),
  assigneeId: idSchema('account').nullable(),
  areaId: idSchema('area')
    .nullable()
    .describe(
      'The area the issue is in: the smallest one whose outline covers it, as the outlines are now. Names are in `GET /v1/staff/areas`.',
    ),
  needsReview: z
    .boolean()
    .describe('True when the AI could not classify it: check category and severity by hand.'),
  heldBack: z
    .boolean()
    .describe(
      'True while residents cannot see the issue: nobody has checked it yet (its analysis failed, the report gave the AI orders, or the AI saw no civic issue in it). Any change a staff member makes to it shows it to residents, and so does a later analysis that finds a civic issue.',
    ),
  version: z
    .number()
    .int()
    .describe('Send it back when changing the issue; a stale value gets VERSION_CONFLICT.'),
  reportedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type IssueSummary = z.infer<typeof issueSummarySchema>;

export const issueMediaSchema = z.object({
  id: idSchema('media'),
  kind: z.enum(['report', 'resolution']).describe('Photo from the resident, or proof of the fix.'),
  url: z.string().describe('Signed link, valid for one hour. Use it directly in an <img>.'),
  thumbnailUrl: z
    .string()
    .describe('The same photo, at most 400 px and always WebP, for lists and previews.'),
  contentType: z.string(),
});
export type IssueMedia = z.infer<typeof issueMediaSchema>;

/** Who settled an automatic step: a model, or a rule that needs none. */
export const DECIDED_BY = ['ai', 'rule'] as const;
export type DecidedBy = (typeof DECIDED_BY)[number];

export const issueEventAiSchema = z.object({
  confidence: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .describe('How sure the AI was, 0 to 1. Null when the step has no confidence.'),
  model: z.string().nullable().describe('The model that answered. Null when a rule did.'),
  promptVersion: z
    .string()
    .nullable()
    .describe('The version of the instructions the model was given.'),
  verdict: z
    .string()
    .nullable()
    .describe(
      'On a duplicate entry: `same`, `different` or `unsure`. On a `RESOLUTION_CHECK` note: the verdict of `resolutionCheck`. Null elsewhere.',
    ),
});
export type IssueEventAi = z.infer<typeof issueEventAiSchema>;

/** Per text field of an issue, a list of languages. */
const machineTranslatedSchema = z.object({
  title: z.array(z.string()),
  description: z.array(z.string()),
});

export const issueEventSchema = z.object({
  id: z.number().int(),
  type: z.enum(ISSUE_EVENT_TYPES),
  fromStatus: z.enum(ISSUE_STATUSES).nullable(),
  toStatus: z.enum(ISSUE_STATUSES).nullable(),
  actorType: z.enum(ACTOR_TYPES),
  actorId: z.string().nullable().describe('Staff account ID; null for the system and residents.'),
  note: z.string().nullable().describe('What a person typed, as typed. Never system text.'),
  reason: z
    .enum(ISSUE_EVENT_REASONS)
    .nullable()
    .describe(
      'On entries the system wrote: why. `NOT_CIVIC`: the automatic check found no civic issue. `CLASSIFICATION_FAILED`: the AI could not classify it; staff should check it. `INSTRUCTIONS_IN_INPUT`: the report tried to give the AI orders, so a person should check its classification. `POSSIBLE_DUPLICATE`: the AI thinks this may be the issue in `possibleDuplicateOf`; a manager decides. `RESOLUTION_CHECK`: the AI opinion on the photos of the fix, in `resolutionCheck`. `TRANSFERRED`: another municipality passed the issue on to this one. `RESIDENTS_SAY_GONE`: three residents answered that the problem is no longer there; staff should check. Show your own text for each.',
    ),
  category: z
    .enum(ISSUE_CATEGORIES)
    .nullable()
    .describe('On a `classified` entry: the category it set. Null on every other entry.'),
  fieldRoleId: idSchema('fieldRole')
    .nullable()
    .describe(
      'On an `assigned` entry: the team the issue was routed to (null when the routing was cleared). Null on every other entry.',
    ),
  matchedBy: z
    .enum(DECIDED_BY)
    .nullable()
    .describe(
      'What decided an automatic step. On an `assigned` entry of the system: `ai` when the AI chose the team, `rule` when the fixed category rule did. On an `upvoted` entry that came from a merged report, and on a `POSSIBLE_DUPLICATE` note: `ai` when the AI compared the two, `rule` when distance and category alone decided. Null when a person did it.',
    ),
  edited: machineTranslatedSchema
    .nullable()
    .describe(
      'On an `edited` entry: the languages of the title and of the description a staff member rewrote. Null on every other entry.',
    ),
  ai: issueEventAiSchema
    .nullable()
    .describe(
      'What the AI said, on the entries it had a part in. For managers only: null for a viewer and a field officer, and on entries without AI.',
    ),
  at: z.iso.datetime(),
});
export type IssueEvent = z.infer<typeof issueEventSchema>;

export const issueDetailSchema = issueSummarySchema.extend({
  description: localizedTextSchema
    .nullable()
    .describe('What the resident wrote, with translations. Null when they wrote nothing.'),
  allowedTransitions: z
    .array(z.enum(ISSUE_STATUSES))
    .describe('Statuses the issue can move to now. Show only these buttons.'),
  residentCategory: z
    .enum(ISSUE_CATEGORIES)
    .nullable()
    .describe(
      'The category the resident chose on the report form; null when they chose none. `category` is what the AI or staff decided: show both when they differ.',
    ),
  machineTranslated: machineTranslatedSchema.describe(
    'The languages of the title and of the description that the AI wrote and no person has checked. Mark them as such. A language a staff member edits (`PATCH .../texts`) leaves this list for good.',
  ),
  media: z.array(issueMediaSchema),
  history: z.array(issueEventSchema).describe('Newest first, at most 50 entries.'),
  resolvedAt: z.iso.datetime().nullable(),
  stillThere: stillThereSchema,
  hazards: z
    .array(z.string())
    .describe(
      'What makes it dangerous, as codes (`traffic_hazard`, `electrical`, ...): what the AI saw, or the list staff put in its place (`PATCH .../classification`).',
    ),
  priorityReasons: z
    .array(
      z.object({
        code: z.enum(PRIORITY_REASON_CODES),
        points: z.number().describe('What this part added to the score.'),
      }),
    )
    .describe('Why the score is what it is, largest part first. Show your own text per code.'),
  duplicateOf: idSchema('issue')
    .nullable()
    .describe('When the status is `duplicate`: the issue it was merged into.'),
  resolutionCheck: z
    .object({
      verdict: z.enum(RESOLUTION_VERDICTS),
      confidence: z.number().min(0).max(1),
    })
    .nullable()
    .describe(
      'On a resolved issue: what the AI thinks the photos of the fix show, compared with the photos of the report. `resolved`, `partly_resolved`, `not_resolved`, `different_place` or `cannot_tell`. An opinion for the manager; it changes nothing. Null until the check has run, and when there is no AI.',
    ),
  possibleDuplicateOf: idSchema('issue')
    .nullable()
    .describe(
      'An open issue the AI thinks may be the same problem, without being sure. Offer the manager to compare the two and merge them. Null once either of the two is closed or moved to another municipality, or when there is none.',
    ),
});
export type IssueDetail = z.infer<typeof issueDetailSchema>;

const booleanQuery = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'));

export const ISSUE_SORTS = ['newest', 'oldest', 'most_upvoted', 'priority'] as const;
export type IssueSort = (typeof ISSUE_SORTS)[number];

export const issueListQuerySchema = z
  .object({
    status: csvOf(z.enum(ISSUE_STATUSES)).meta({
      description: 'Comma-separated statuses. Leave out for all.',
      example: 'reported,acknowledged',
    }),
    category: csvOf(z.enum(ISSUE_CATEGORIES)).meta({ description: 'Comma-separated categories.' }),
    severity: csvOf(z.enum(ISSUE_SEVERITIES)).meta({ description: 'Comma-separated severities.' }),
    fieldRoleId: idSchema('fieldRole').optional(),
    areaId: idSchema('area')
      .optional()
      .meta({ description: 'Only issues inside this area, from `GET /v1/staff/areas`.' }),
    assignedToMe: booleanQuery.meta({ description: '`true`: only issues assigned to me.' }),
    needsReview: booleanQuery.meta({ description: '`true`: only issues the AI could not handle.' }),
    sort: z.enum(ISSUE_SORTS).default('newest').meta({
      description:
        '`priority` puts the most urgent first (see `priorityScore`), and among issues of the same score the more severe, then the more supported, then the one waiting longest; `most_upvoted` the most supported.',
    }),
    search: searchQuery,
    ...pageQueryShape,
  })
  .strict();
export type IssueListQuery = z.output<typeof issueListQuerySchema>;

export const issueIdParamsSchema = z.object({ issueId: idSchema('issue') }).strict();

export const NOTE_MAX_LENGTH = 2000;

export const changeStatusBodySchema = z
  .object({
    to: z.enum(ISSUE_STATUSES).describe('The new status. Must be in `allowedTransitions`.'),
    version: z.number().int().min(1).describe('The `version` you last read.'),
    note: z.string().trim().min(1).max(NOTE_MAX_LENGTH).optional(),
  })
  .strict();
export type ChangeStatusBody = z.infer<typeof changeStatusBodySchema>;

export const mergeBodySchema = z
  .object({
    intoIssueId: idSchema('issue').describe('The issue to keep. Must be open.'),
    version: z.number().int().min(1).describe('The `version` you last read of this issue.'),
    note: z.string().trim().min(1).max(NOTE_MAX_LENGTH).optional(),
  })
  .strict();
export type MergeBody = z.infer<typeof mergeBodySchema>;

export const transferBodySchema = z
  .object({
    toMunicipalityId: z
      .string()
      .min(1)
      .describe('The municipality that should handle the issue, from `GET /v1/municipalities`.'),
    version: z.number().int().min(1).describe('The `version` you last read of this issue.'),
    note: z.string().trim().min(1).max(NOTE_MAX_LENGTH).optional(),
  })
  .strict();
export type TransferBody = z.infer<typeof transferBodySchema>;

export const transferResultSchema = z.object({
  issueId: idSchema('issue').describe('Unchanged: the issue keeps its ID.'),
  refCode: refCode.describe('Unchanged: residents keep the code they were given.'),
  municipalityId: z.string().describe('The municipality that now has the issue.'),
});
export type TransferResult = z.infer<typeof transferResultSchema>;

export const assignBodySchema = z
  .object({
    fieldRoleId: idSchema('fieldRole').nullable().optional(),
    assigneeId: idSchema('account').nullable().optional(),
    version: z.number().int().min(1),
  })
  .strict()
  .refine((body) => body.fieldRoleId !== undefined || body.assigneeId !== undefined, {
    message: 'Send fieldRoleId, assigneeId or both',
    params: { code: 'REQUIRED' },
  });
export type AssignBody = z.infer<typeof assignBodySchema>;

export const editTextsBodySchema = z
  .object({
    title: localizedTextSchema
      .optional()
      .describe('Only the languages to rewrite, e.g. `{ "en": "Open manhole" }`.'),
    description: localizedTextSchema.optional().describe('Only the languages to rewrite.'),
    version: z.number().int().min(1).describe('The `version` you last read.'),
  })
  .strict()
  .refine((body) => body.title !== undefined || body.description !== undefined, {
    message: 'Send title, description or both',
    params: { code: 'REQUIRED' },
  });
export type EditTextsBody = z.infer<typeof editTextsBodySchema>;

export const classifyBodySchema = z
  .object({
    category: z.enum(ISSUE_CATEGORIES).optional().describe('The right category.'),
    severity: z.enum(ISSUE_SEVERITIES).optional().describe('The right severity.'),
    hazards: z
      .array(z.enum(HAZARDS))
      .max(HAZARDS.length)
      .optional()
      .describe(
        'The whole right list of what makes it dangerous: it replaces the one the AI gave. Empty when nothing does.',
      ),
    version: z.number().int().min(1).describe('The `version` you last read.'),
  })
  .strict()
  .refine(
    (body) => [body.category, body.severity, body.hazards].some((sent) => sent !== undefined),
    {
      message: 'Send category, severity, hazards or several of them',
      params: { code: 'REQUIRED' },
    },
  );
export type ClassifyBody = z.infer<typeof classifyBodySchema>;

/**
 * Who may move an issue where. The status machine says which moves exist; this says
 * which of them each role may make. Rejecting a report or closing it as a duplicate
 * is a manager's call.
 */
export const MANAGER_ONLY_TARGETS: readonly IssueStatus[] = ['rejected', 'duplicate'];

export function staffAllowedTransitions(role: TenantScopedRole, from: IssueStatus): IssueStatus[] {
  if (role === 'viewer') return [];
  return allowedTransitions(from).filter(
    (to) => role === 'municipality_manager' || !MANAGER_ONLY_TARGETS.includes(to),
  );
}

/** Text fields of the resolve endpoint (multipart: these plus `photos`). */
export const resolveIssueFieldsSchema = z
  .object({
    note: z.string().trim().min(1).max(NOTE_MAX_LENGTH).describe('What was done.'),
    version: z.coerce.number().int().min(1).describe('The `version` you last read.'),
  })
  .strict();
export type ResolveIssueFields = z.output<typeof resolveIssueFieldsSchema>;
