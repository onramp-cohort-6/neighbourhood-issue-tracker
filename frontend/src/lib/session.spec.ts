import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSession, destination, readSession, subscribeSession, workspaceFor, writeSession } from "./session";

const store = new Map<string, string>();
vi.stubGlobal("sessionStorage", {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
});

beforeEach(() => store.clear());

describe("the stored session", () => {
  it("is read back as it was written, and listeners hear about it", () => {
    const listener = vi.fn();
    const stop = subscribeSession(listener);
    writeSession({ kind: "resident", municipalityId: "mun_demo" });
    expect(readSession()).toEqual({ kind: "resident", municipalityId: "mun_demo" });
    expect(readSession()).toBe(readSession());
    clearSession();
    expect(readSession()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("treats damaged or foreign values as signed out", () => {
    for (const raw of ["{", "42", JSON.stringify({ kind: "staff", accessToken: "a" }), JSON.stringify({ kind: "other" })]) {
      store.set("baladi-session", raw);
      expect(readSession()).toBeNull();
    }
  });
});

describe("where a role lands", () => {
  it("sends each role to its own workspace", () => {
    expect(destination("resident")).toBe("/resident");
    expect(destination("viewer")).toBe("/municipal");
    expect(destination("master_admin")).toBe("/master-admin");
    expect(workspaceFor("field_officer")).toBe("municipal");
  });
});
