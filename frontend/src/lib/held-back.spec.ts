import { describe, expect, it } from "vitest";
import { awaitsCheck } from "./held-back";

describe("awaitsCheck", () => {
  it("is true for a held-back issue staff can still check", () => {
    expect(awaitsCheck({ heldBack: true, status: "reported" })).toBe(true);
    expect(awaitsCheck({ heldBack: true, status: "acknowledged" })).toBe(true);
  });

  it("is false for a report that was rejected automatically", () => {
    expect(awaitsCheck({ heldBack: true, status: "rejected" })).toBe(false);
  });

  it("is false for an issue residents can see", () => {
    expect(awaitsCheck({ heldBack: false, status: "reported" })).toBe(false);
  });
});
