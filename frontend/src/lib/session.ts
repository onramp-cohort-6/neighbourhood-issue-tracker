import type { StaffRole } from "./api/types";

export type Role = "resident" | StaffRole;
export type Workspace = "resident" | "municipal" | "master";

export type ResidentSession = { kind: "resident"; municipalityId: string };
export type StaffSession = {
  kind: "staff";
  accessToken: string;
  refreshToken: string;
  staff: { id: string; email: string; displayName: string; role: StaffRole; municipalityId: string | null };
};
export type Session = ResidentSession | StaffSession;

/** Session storage: each tab signs in on its own, and closing the tab forgets the tokens. */
const storageKey = "baladi-session";
const listeners = new Set<() => void>();
let cached: { raw: string | null; session: Session | null } = { raw: null, session: null };

export const roleOf = (session: Session): Role => (session.kind === "staff" ? session.staff.role : "resident");

export function workspaceFor(role: Role): Workspace {
  return role === "master_admin" ? "master" : role === "resident" ? "resident" : "municipal";
}

export function destination(role: Role): string {
  return { master: "/master-admin", resident: "/resident", municipal: "/municipal" }[workspaceFor(role)];
}

function parse(raw: string | null): Session | null {
  try {
    const value = JSON.parse(raw ?? "null");
    if (value?.kind === "resident" && typeof value.municipalityId === "string") return value;
    if (value?.kind === "staff" && value.accessToken && value.refreshToken && value.staff?.role) return value;
  } catch { /* Not ours, or damaged: treated as signed out. */ }
  return null;
}

/** Returns the same object until the stored value changes, as `useSyncExternalStore` needs. */
export function readSession(): Session | null {
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(storageKey); } catch { /* Storage is turned off. */ }
  if (raw !== cached.raw) cached = { raw, session: parse(raw) };
  return cached.session;
}

/** Throws when the browser does not allow session storage. */
export function writeSession(session: Session) {
  sessionStorage.setItem(storageKey, JSON.stringify(session));
  listeners.forEach(listener => listener());
}

export function clearSession() {
  try { sessionStorage.removeItem(storageKey); } catch { /* Nothing was stored. */ }
  listeners.forEach(listener => listener());
}

export function subscribeSession(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
