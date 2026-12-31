import { z } from 'zod';
import { idSchema } from './ids.js';
import { pageQueryShape } from './pagination.js';

/**
 * AUDIT LOG
 *
 * Every change a staff member makes in a municipality is recorded once: who did what
 * to which record, and when. So are their sign-ins and password changes. The log is append-only and belongs to the municipality,
 * so it is kept in that municipality's own database.
 *
 * Each entry is a code plus IDs, never text: the dashboard shows its own wording for
 * each `action`, in the reader's language.
 */
export const AUDIT_TARGET_TYPES = ['issue', 'staff', 'field_role', 'area'] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

export const AUDIT_ACTIONS = [
  'issue.status_changed',
  'issue.assigned',
  'issue.classified',
  'issue.edited',
  'issue.merged',
  'issue.transferred_out',
  'issue.transferred_in',
  'staff.invited',
  'staff.updated',
  'staff.setup_link_sent',
  'staff.signed_in',
  'staff.password_set',
  'staff.password_changed',
  'field_role.created',
  'field_role.updated',
  'area.created',
  'area.updated',
  'area.deleted',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The record type an action is about: the part of the code before the dot. */
export function auditTargetTypeOf(action: AuditAction): AuditTargetType {
  return action.slice(0, action.indexOf('.')) as AuditTargetType;
}

export const auditEntrySchema = z.object({
  id: z.number().int(),
  action: z
    .enum(AUDIT_ACTIONS)
    .describe('What was done. Show your own text for each code, in the reader’s language.'),
  actor: z
    .object({
      id: idSchema('account'),
      displayName: z
        .string()
        .nullable()
        .describe(
          'Null when the person is not staff of this municipality: the platform admin, or a manager of the municipality an issue came from.',
        ),
    })
    .describe('Who did it.'),
  target: z
    .object({
      type: z.enum(AUDIT_TARGET_TYPES),
      id: z
        .string()
        .describe(
          'An issue, staff account, field role or area ID, by `type`. Names come from the lists you already have: `GET /v1/staff/members`, `GET /v1/staff/field-roles` and `GET /v1/staff/areas`.',
        ),
    })
    .describe('The record that was changed.'),
  data: z
    .record(z.string(), z.unknown())
    .describe(
      'Details of the change, by `action`. Issues always carry `refCode`. Status changes: `fromStatus`, `toStatus`. Assignments: `fieldRoleId`, `assigneeId`. Classifications: `category`, `severity`, `previous`, and `hazards` when the list was corrected. Merges: `mergedFrom`. Transfers: `fromMunicipalityId`, `toMunicipalityId`. Staff, field role and area updates: `changed`, the names of the fields that changed, and for staff the new `role` and `active`. A removed area: its `name`, which is nowhere else afterwards. Sign-ins and password changes: empty; the target is the person themself.',
    ),
  at: z.iso.datetime(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

export const auditLogQuerySchema = z
  .object({
    targetType: z
      .enum(AUDIT_TARGET_TYPES)
      .optional()
      .meta({ description: 'Only changes to this kind of record.' }),
    action: z.enum(AUDIT_ACTIONS).optional().meta({
      description: 'Only this action, for example `staff.signed_in` for a list of sign-ins.',
    }),
    targetId: z.string().min(1).max(64).optional().meta({
      description: 'Only changes to this record: an issue, staff account, field role or area ID.',
    }),
    actorId: idSchema('account')
      .optional()
      .meta({ description: 'Only changes this staff member made.' }),
    ...pageQueryShape,
  })
  .strict();
export type AuditLogQuery = z.output<typeof auditLogQuerySchema>;

export const auditLogPageSchema = z.object({
  items: z.array(auditEntrySchema).describe('Newest first.'),
  nextCursor: z.string().nullable(),
});
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
