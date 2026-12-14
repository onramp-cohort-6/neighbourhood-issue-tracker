import { z } from 'zod';
import { idSchema } from './ids.js';
import { ISSUE_CATEGORIES, ISSUE_SEVERITIES } from './issue.js';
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
    name: localizedTextSchema.optional(),
    description: localizedTextSchema.optional(),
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

/** Numbers for the top of the staff dashboard. */
export const dashboardSummarySchema = z.object({
  byStatus: z.record(z.enum(ISSUE_STATUSES), z.number().int()).describe('Every status, 0 if none.'),
  openByCategory: z
    .record(z.enum(ISSUE_CATEGORIES), z.number().int())
    .describe('Open issues per category; categories with none are left out.'),
  openBySeverity: z.record(z.enum(ISSUE_SEVERITIES), z.number().int()),
  needsReview: z.number().int().describe('Open issues the AI could not classify.'),
  resolvedLast30Days: z.number().int(),
  medianHoursToResolve: z
    .number()
    .nullable()
    .describe('Over issues resolved in the last 30 days. Null when there are none.'),
});
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>;
