import { z } from 'zod';
import { idSchema } from './ids.js';
import { ACTOR_TYPES, ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
import { ISSUE_STATUSES } from './issue-status.js';
import { localizedTextSchema } from './locale.js';
import { STAFF_ROLES } from './roles.js';

/**
 * FIELD ROLES
 *
 * A job a field officer holds in one municipality, e.g. "Roads and sidewalks".
 * New issues are routed to a role by the AI: it reads the description and the
 * categories listed here. Names and descriptions are multilingual.
 */
export const fieldRoleSchema = z.object({
  id: idSchema('fieldRole'),
  name: localizedTextSchema,
  description: localizedTextSchema.describe('What the role covers. The AI routes issues by it.'),
  categories: z.array(z.enum(ISSUE_CATEGORIES)).describe('Categories this role usually handles.'),
  machineTranslated: z
    .object({ name: z.array(z.string()), description: z.array(z.string()) })
    .describe(
      'The languages of the name and of the description that the AI wrote and no person has checked.',
    ),
  active: z.boolean(),
  memberCount: z.number().int(),
});
export type FieldRole = z.infer<typeof fieldRoleSchema>;

export const createFieldRoleBodySchema = z
  .object({
    name: localizedTextSchema,
    description: localizedTextSchema,
    categories: z.array(z.enum(ISSUE_CATEGORIES)).max(ISSUE_CATEGORIES.length).default([]),
  })
  .strict();
export type CreateFieldRoleBody = z.output<typeof createFieldRoleBodySchema>;

export const updateFieldRoleBodySchema = z
  .object({
    name: localizedTextSchema
      .optional()
      .describe(
        'Only the languages to rewrite. The others a person wrote stay; the ones the AI wrote are written again from the new text.',
      ),
    description: localizedTextSchema.optional().describe('Only the languages to rewrite.'),
    categories: z.array(z.enum(ISSUE_CATEGORIES)).max(ISSUE_CATEGORIES.length).optional(),
    active: z.boolean().optional(),
  })
  .strict();
export type UpdateFieldRoleBody = z.output<typeof updateFieldRoleBodySchema>;

export const fieldRoleIdParamsSchema = z.object({ fieldRoleId: idSchema('fieldRole') }).strict();

export const staffMemberSchema = z.object({
  id: idSchema('account'),
  displayName: z.string(),
  email: z.string(),
  role: z.enum(STAFF_ROLES),
  fieldRoleId: idSchema('fieldRole').nullable(),
  active: z.boolean(),
});
export type StaffMember = z.infer<typeof staffMemberSchema>;

/** How many entries `recentActivity` holds at most. */
export const DASHBOARD_ACTIVITY_LIMIT = 10;

/** What the dashboard lists as activity; the other history entries are detail of one issue. */
export const DASHBOARD_ACTIVITY_TYPES = ['created', 'status_changed', 'upvoted'] as const;

/** One line of recent activity: a history entry with the issue it belongs to. Codes only. */
export const dashboardActivitySchema = z.object({
  id: z.number().int().describe('The history entry. Larger is newer.'),
  type: z.enum(DASHBOARD_ACTIVITY_TYPES),
  issueId: idSchema('issue'),
  refCode: z.string(),
  title: localizedTextSchema,
  category: z.enum(ISSUE_CATEGORIES),
  fromStatus: z.enum(ISSUE_STATUSES).nullable(),
  toStatus: z.enum(ISSUE_STATUSES).nullable().describe('Set on `status_changed`.'),
  actorType: z.enum(ACTOR_TYPES),
  at: z.iso.datetime(),
});
export type DashboardActivity = z.infer<typeof dashboardActivitySchema>;

/** Numbers for the top of the staff dashboard. */
export const dashboardSummarySchema = z.object({
  byStatus: z.record(z.enum(ISSUE_STATUSES), z.number().int()).describe('Every status, 0 if none.'),
  openByCategory: z
    .partialRecord(z.enum(ISSUE_CATEGORIES), z.number().int())
    .describe('Open issues per category; categories with none are left out.'),
  openBySeverity: z.record(z.enum(ISSUE_SEVERITIES), z.number().int()),
  needsReview: z.number().int().describe('Open issues the AI could not classify.'),
  resolvedLast30Days: z.number().int(),
  medianHoursToResolve: z
    .number()
    .nullable()
    .describe('Over issues resolved in the last 30 days. Null when there are none.'),
  averageHoursToResolve: z
    .number()
    .nullable()
    .describe('The mean over the same issues as the median. Null when there are none.'),
  resolutionRate: z
    .number()
    .min(0)
    .max(1)
    .nullable()
    .describe(
      'Of the issues reported in the last 30 days, the share that is resolved, 0 to 1. Rejected reports and duplicates are not counted. Null when none was reported.',
    ),
  recentActivity: z
    .array(dashboardActivitySchema)
    .max(DASHBOARD_ACTIVITY_LIMIT)
    .describe('The latest new issues, status changes and upvotes, newest first.'),
});
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
