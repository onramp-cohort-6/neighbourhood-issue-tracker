import type { paths } from "./schema";

type Json<Operation> = Operation extends { responses: { 200: { content: { "application/json": infer Body } } } } ? Body : never;
type Get<Path extends keyof paths> = paths[Path] extends { get: infer Operation } ? Json<Operation> : never;
type Item<List> = List extends { items: (infer One)[] } ? One : never;

export type Municipality = Item<Get<"/v1/municipalities">>;
export type LocalizedText = Municipality["name"];

export type PublicIssue = Item<Get<"/v1/issues">>;
export type PublicIssueDetail = Get<"/v1/issues/{issueId}">;
export type NearbyIssue = Item<Get<"/v1/map/nearby">>;
export type MyReport = Item<Get<"/v1/reports/mine">>;

export type StaffIssue = Item<Get<"/v1/staff/issues">>;
export type StaffIssueDetail = Get<"/v1/staff/issues/{issueId}">;
export type DashboardSummary = Get<"/v1/staff/dashboard/summary">;
export type FieldRole = Item<Get<"/v1/staff/field-roles">>;
export type StaffRole = Get<"/v1/auth/me">["role"];

export type Status = PublicIssue["status"];
export type Category = PublicIssue["category"];
export type Severity = PublicIssue["severity"];

type Body<Path extends keyof paths, Method extends "post" | "patch"> =
  paths[Path] extends Record<Method, { requestBody?: { content: { "application/json": infer Sent } } }> ? Sent : never;

export type Hazard = NonNullable<Body<"/v1/staff/issues/{issueId}/classification", "patch">["hazards"]>[number];

export type Member = Item<Get<"/v1/staff/members">>;
export type MemberInvite = Body<"/v1/staff/members", "post">;
export type MemberChange = Body<"/v1/staff/members/{accountId}", "patch">;
export type FieldRoleInput = Body<"/v1/staff/field-roles", "post">;
export type FieldRoleChange = Body<"/v1/staff/field-roles/{fieldRoleId}", "patch">;
export type AuditEntry = Item<Get<"/v1/staff/audit-log">>;
export type AuditAction = AuditEntry["action"];
export type AdminMunicipality = Item<Get<"/v1/admin/municipalities">>;
export type MunicipalityInput = Body<"/v1/admin/municipalities", "post">;
export type MunicipalityChange = Body<"/v1/admin/municipalities/{municipalityId}", "patch">;
export type Boundary = NonNullable<MunicipalityInput["boundary"]>;
export type Area = Item<Get<"/v1/staff/areas">>;
export type AreaInput = Body<"/v1/staff/areas", "post">;
export type UnassignedReport = Item<Get<"/v1/admin/reports/unassigned">>;
export type SetupLink = { setupToken: string; purpose: "invite" | "reset"; expiresAt: string };
