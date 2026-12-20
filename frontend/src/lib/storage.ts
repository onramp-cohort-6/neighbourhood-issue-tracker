import { isIssue, type Issue } from "./issues";

// v3: issues carry a real map position instead of illustrative x/y.
export const storageKey = "baladi-neighborhood-v3";

export type StoredState = { issues: Issue[]; supported: string[]; email: string; subscribed: boolean };

export function loadState(): StoredState | null {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return null;
    const data = JSON.parse(saved);
    if (!Array.isArray(data.issues) || !data.issues.every(isIssue)) return null;
    return {
      issues: data.issues,
      supported: Array.isArray(data.supported) ? data.supported : [],
      email: typeof data.email === "string" ? data.email : "",
      subscribed: Boolean(data.subscribed),
    };
  } catch {
    return null; // Start fresh if storage is unavailable or corrupt.
  }
}

/** Returns false when the browser refuses the write (quota exceeded, private mode). */
export function saveState(state: StoredState): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
