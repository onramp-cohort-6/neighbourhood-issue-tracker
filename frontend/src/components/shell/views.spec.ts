import { describe, expect, it } from "vitest";
import { bottomNavigationFor, canOpen, homeViewFor, isStaffView, navigationFor } from "./views";

describe("what each role can open", () => {
  it("gives residents only the resident pages", () => {
    expect(homeViewFor("resident")).toBe("overview");
    expect(canOpen("resident", "mine")).toBe(true);
    expect(canOpen("resident", "municipal")).toBe(false);
    expect(canOpen("resident", "account")).toBe(false);
  });

  it("keeps staff management for managers", () => {
    expect(canOpen("municipality_manager", "team")).toBe(true);
    expect(canOpen("municipality_manager", "activity")).toBe(true);
    for (const role of ["field_officer", "viewer"] as const) {
      expect(canOpen(role, "municipal")).toBe(true);
      expect(canOpen(role, "team")).toBe(false);
      expect(canOpen(role, "activity")).toBe(false);
      expect(canOpen(role, "account")).toBe(true);
    }
    expect(canOpen("viewer", "digest")).toBe(true);
    expect(canOpen("field_officer", "digest")).toBe(false);
  });

  it("keeps the areas for managers", () => {
    expect(canOpen("municipality_manager", "areas")).toBe(true);
    for (const role of ["field_officer", "viewer", "master_admin", "resident"] as const) expect(canOpen(role, "areas")).toBe(false);
  });

  it("lets the platform administrator manage municipalities and inspect one", () => {
    expect(navigationFor("master_admin").map(item => item.view)).toEqual(["master", "municipalities", "settings", "account"]);
    expect(canOpen("master_admin", "municipal")).toBe(true);
    expect(canOpen("master_admin", "team")).toBe(false);
  });

  it("keeps the logo and colour for managers and the platform administrator", () => {
    expect(canOpen("municipality_manager", "settings")).toBe(true);
    expect(canOpen("master_admin", "settings")).toBe(true);
    for (const role of ["field_officer", "viewer", "resident"] as const) expect(canOpen(role, "settings")).toBe(false);
  });

  it("fits the phone's bottom bar", () => {
    expect(bottomNavigationFor("resident").map(item => item.view)).toEqual(["overview", "explore", "map", "mine"]);
    expect(bottomNavigationFor("municipality_manager")).toHaveLength(5);
  });

  it("knows which pages use the staff layout", () => {
    expect(isStaffView("explore")).toBe(false);
    expect(isStaffView("account")).toBe(true);
  });
});
