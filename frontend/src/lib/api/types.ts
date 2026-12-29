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
export type FieldRole = Item<Get<"/v1/staff/field-roles">>;
export type StaffRole = Get<"/v1/auth/me">["role"];

export type Status = PublicIssue["status"];
export type Category = PublicIssue["category"];
export type Severity = PublicIssue["severity"];
