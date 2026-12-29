import { describe, expect, it } from "vitest";
import { matchLocale, switchLocalePath } from "./config";

describe("matchLocale", () => {
  it("picks the supported language the browser prefers most", () => {
    expect(matchLocale("de;q=0.9, ar-LB;q=0.8, en;q=0.5")).toBe("ar");
  });

  it("falls back to English", () => {
    expect(matchLocale(null)).toBe("en");
    expect(matchLocale("de, ja")).toBe("en");
  });
});

describe("switchLocalePath", () => {
  it("replaces the language and keeps the page", () => {
    expect(switchLocalePath("/en/resident", "ar")).toBe("/ar/resident");
  });

  it("adds a language to a path without one", () => {
    expect(switchLocalePath("/login", "ar")).toBe("/ar/login");
  });
});
