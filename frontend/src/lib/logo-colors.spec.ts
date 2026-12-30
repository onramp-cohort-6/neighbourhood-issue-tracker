import { describe, expect, it } from "vitest";
import { dominantColors } from "./logo-colors";

/** Pixels from [r, g, b, a, how many] rows. */
function pixels(...areas: [number, number, number, number, number][]) {
  return new Uint8ClampedArray(areas.flatMap(([r, g, b, a, count]) => Array.from({ length: count }, () => [r, g, b, a]).flat()));
}

describe("colours of a logo", () => {
  it("lists the colours by how much of the logo they cover", () => {
    expect(dominantColors(pixels([200, 60, 50, 255, 10], [18, 78, 140, 255, 30]))).toEqual(["#124e8c", "#c83c32"]);
  });

  it("ignores the see-through background", () => {
    expect(dominantColors(pixels([0, 0, 0, 0, 500], [18, 78, 140, 255, 5]))).toEqual(["#124e8c"]);
  });

  it("puts white, black and grey after real colours, however much they cover", () => {
    expect(dominantColors(pixels([255, 255, 255, 255, 900], [20, 20, 20, 255, 400], [240, 180, 40, 255, 40]))[0]).toBe("#f0b428");
  });

  it("offers one of several close shades, and no more than the limit", () => {
    expect(dominantColors(pixels([18, 78, 140, 255, 9], [22, 82, 150, 255, 8], [30, 90, 160, 255, 7]))).toHaveLength(1);
    const many = pixels([255, 0, 0, 255, 5], [0, 255, 0, 255, 5], [0, 0, 255, 255, 5], [255, 255, 0, 255, 5], [255, 0, 255, 255, 5]);
    expect(dominantColors(many, 3)).toHaveLength(3);
  });

  it("leaves out the blended pixels along the edges", () => {
    expect(dominantColors(pixels([18, 78, 140, 255, 600], [240, 180, 40, 255, 300], [129, 129, 90, 255, 4]))).toEqual(["#124e8c", "#f0b428"]);
  });

  it("returns nothing for an empty or fully see-through image", () => {
    expect(dominantColors(new Uint8ClampedArray(0))).toEqual([]);
    expect(dominantColors(pixels([10, 20, 30, 0, 50]))).toEqual([]);
  });
});
