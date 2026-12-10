/**
 * The four roles agreed on December 8.
 *
 * - resident: anonymous, identified only by a device ID; never has an account.
 * - field_officer: municipal staff, assigned to a department role by a manager;
 *   sees only tickets routed to that role.
 * - municipality_manager: manages field officers and their roles in one municipality.
 * - master_admin: platform-wide; oversees every municipality.
 */
export const ROLES = ['resident', 'field_officer', 'municipality_manager', 'master_admin'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that sign in with an account (everything except the anonymous resident). */
export const STAFF_ROLES = [
  'field_officer',
  'municipality_manager',
  'master_admin',
] as const satisfies readonly Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Roles tied to exactly one municipality. `master_admin` is platform-wide. */
export const TENANT_SCOPED_ROLES = [
  'field_officer',
  'municipality_manager',
] as const satisfies readonly Role[];
