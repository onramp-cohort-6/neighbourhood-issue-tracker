import type { Municipality } from "./issues";
import type { DemoSession, Role } from "./session";

/**
 * Demo-only accounts. There is no backend: this stands in for it so the sign-in
 * flow behaves like the real one (credentials in, tenant and role come from the account).
 * Never ship credentials in client code.
 */
export const demoPassword = "baladi-demo";

export type Account = { email: string; role: Exclude<Role, "resident">; municipality: Municipality };

export const accounts: Account[] = [
  { email: "admin.beirut@baladi.lb", role: "admin", municipality: "beirut" },
  { email: "officer.beirut@baladi.lb", role: "officer", municipality: "beirut" },
  { email: "viewer.beirut@baladi.lb", role: "viewer", municipality: "beirut" },
  { email: "admin.byblos@baladi.lb", role: "admin", municipality: "byblos" },
  { email: "master@baladi.lb", role: "master", municipality: "beirut" },
];

/** Resolves to the session for valid credentials, or null. Includes a short delay like a network call. */
export async function signIn(email: string, password: string): Promise<DemoSession | null> {
  await new Promise(resolve => setTimeout(resolve, 600));
  const account = accounts.find(item => item.email === email.trim().toLowerCase());
  if (!account || password !== demoPassword) return null;
  return { role: account.role, municipality: account.municipality, email: account.email };
}
