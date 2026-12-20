import { municipalities, type Municipality } from "./issues";

export const roles = ["resident", "admin", "officer", "viewer", "master"] as const;
export type Role = (typeof roles)[number];
/** `email` is set for signed-in staff; residents are anonymous. */
export type DemoSession = { role: Role; municipality: Municipality; email?: string };
export type Workspace = "resident" | "municipal" | "master";

export const sessionKey = "baladi-demo-session";

export const isStaff = (role: Role) => role !== "resident";
export const canManageIssues = (role: Role) => role === "admin" || role === "officer";

export function workspaceFor(role: Role): Workspace {
  return role === "master" ? "master" : role === "resident" ? "resident" : "municipal";
}
export function destination(role: Role): string {
  return { master: "/master-admin", resident: "/resident", municipal: "/municipal" }[workspaceFor(role)];
}

export function readSession(): DemoSession | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(sessionKey) || "null");
    return value && roles.includes(value.role) && municipalities.includes(value.municipality) && (value.email === undefined || typeof value.email === "string") ? value : null;
  } catch {
    return null;
  }
}
export function writeSession(session: DemoSession) {
  sessionStorage.setItem(sessionKey, JSON.stringify(session));
}
export function clearSession() {
  try { sessionStorage.removeItem(sessionKey); } catch { /* Session storage may be disabled after entry. */ }
}
