import { describe, expect, it } from "vitest";
import { emptied, hasText, namesOf, rewritten, toLocalized } from "./localized-fields";

describe("names in three languages", () => {
  it("reads the three languages of a stored name", () => {
    expect(namesOf({ en: "Roads", fr: "Voirie" })).toEqual({ en: "Roads", ar: "", fr: "Voirie" });
  });

  it("sends only the languages that were filled in", () => {
    expect(toLocalized({ en: " Roads ", ar: "  ", fr: "Voirie" })).toEqual({ en: "Roads", fr: "Voirie" });
    expect(hasText({ en: "", ar: " ", fr: "" })).toBe(false);
    expect(hasText({ en: "", ar: "", fr: "Voirie" })).toBe(true);
  });

  it("sends only the languages a person rewrote", () => {
    const before = { en: "Roads", ar: "الطرق", fr: "Routes" };
    expect(rewritten({ en: "Roads", ar: "الطرق", fr: "Voirie" }, before)).toEqual({ fr: "Voirie" });
    expect(rewritten(namesOf(before), before)).toBeUndefined();
  });

  it("leaves a language that was emptied as it is stored", () => {
    expect(rewritten({ en: "Roads", ar: "", fr: "" }, { en: "Roads", ar: "الطرق" })).toBeUndefined();
  });

  it("names the saved languages the form left empty", () => {
    expect(emptied({ en: "Roads", ar: " ", fr: "" }, { en: "Roads", ar: "الطرق" })).toEqual(["ar"]);
    expect(emptied({ en: "Roads", ar: "", fr: "" })).toEqual([]);
  });
});
