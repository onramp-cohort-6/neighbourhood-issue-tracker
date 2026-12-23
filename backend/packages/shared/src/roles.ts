/**
 * The four roles agreed on December 8, plus the read-only viewer.
 *
 * - resident: anonymous, identified only by a device ID; never has an account.
 * - field_officer: municipal staff, assigned to a department role by a manager;
 *   sees only tickets routed to that role.
 * - municipality_manager: manages field officers and their roles in one municipality.
 * - viewer: municipal staff who can read every issue of their municipality and change
 *   nothing (a mayor, a council member, an auditor).
 * - master_admin: platform-wide; oversees every municipality.
 */
export const ROLES = [
  'resident',
  'field_officer',
  'municipality_manager',
  'viewer',
  'master_admin',
] as const;
export type Role = (typeof ROLES)[number];

/** Roles that sign in with an account (everything except the anonymous resident). */
export const STAFF_ROLES = [
  'field_officer',
  'municipality_manager',
  'viewer',
  'master_admin',
] as const satisfies readonly Role[];
export type StaffRole = (typeof STAFF_ROLES)[number];

/** Roles tied to exactly one municipality. `master_admin` is platform-wide. */
export const TENANT_SCOPED_ROLES = [
  'field_officer',
  'municipality_manager',
  'viewer',
] as const satisfies readonly Role[];

export type TenantScopedRole = (typeof TENANT_SCOPED_ROLES)[number];

/** Municipal roles that may change issues. The viewer is left out: it only reads. */
export const MUNICIPAL_WRITE_ROLES = [
  'field_officer',
  'municipality_manager',
] as const satisfies readonly TenantScopedRole[];
