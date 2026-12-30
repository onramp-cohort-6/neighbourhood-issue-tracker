import { describe, expect, it } from "vitest";
import { brandVariables, contrast, DEFAULT_BRAND, isHexColor, readableOn, textOn } from "./theme";

describe("brand colours", () => {
  it("puts white text on dark colours and dark text on light ones", () => {
    expect(textOn("#1b5e3c")).toBe("#ffffff");
    expect(textOn("#102030")).toBe("#ffffff");
    expect(textOn("#ffd400")).not.toBe("#ffffff");
    expect(textOn("#ffffff")).not.toBe("#ffffff");
  });

  it("makes any colour readable as text on both a light and a dark page", () => {
    for (const color of ["#ffff00", "#ffffff", "#000000", "#ff0000", "#00ffff", "#1b5e3c", "#7f7f7f", "#f8bbd0"]) {
      expect(contrast(readableOn(color, "#ffffff"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
      expect(contrast(readableOn(color, "#161d19"), "#161d19")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("leaves a colour that is already readable as it is", () => {
    expect(readableOn("#1b5e3c", "#ffffff")).toBe("#1b5e3c");
  });

  it("keeps the chosen colour itself for filled things", () => {
    expect(brandVariables("#AB12CD")["--brand"]).toBe("#ab12cd");
  });

  it("falls back to the default for a missing or malformed colour", () => {
    for (const bad of [null, undefined, "", "red", "#12", "url(x)", "#12345g"]) {
      expect(brandVariables(bad)["--brand"]).toBe(DEFAULT_BRAND);
    }
    expect(isHexColor("#1B5E3C")).toBe(true);
    expect(isHexColor("1b5e3c")).toBe(false);
  });
});
