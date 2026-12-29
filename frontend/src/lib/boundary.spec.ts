import { describe, expect, it } from "vitest";
import { parseBoundary, toBoundary } from "./boundary";

describe("toBoundary", () => {
  it("needs three corners", () => {
    expect(toBoundary([{ lat: 33.9, lng: 35.5 }, { lat: 33.9, lng: 35.6 }])).toBeUndefined();
  });

  it("puts longitude first and closes the ring", () => {
    const boundary = toBoundary([{ lat: 33.9, lng: 35.5 }, { lat: 33.9, lng: 35.6 }, { lat: 34, lng: 35.6 }]);
    expect(boundary).toEqual({ type: "Polygon", coordinates: [[[35.5, 33.9], [35.6, 33.9], [35.6, 34], [35.5, 33.9]]] });
  });
});

describe("parseBoundary", () => {
  const polygon = { type: "Polygon", coordinates: [[[35.5, 33.9], [35.6, 33.9], [35.6, 34], [35.5, 33.9]]] };

  it("reads a polygon, alone or wrapped", () => {
    expect(parseBoundary(JSON.stringify(polygon))).toEqual(polygon);
    expect(parseBoundary(JSON.stringify({ type: "Feature", properties: {}, geometry: polygon }))).toEqual(polygon);
    expect(parseBoundary(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", geometry: polygon }] }))).toEqual(polygon);
  });

  it("refuses anything else", () => {
    expect(parseBoundary("not json")).toBeUndefined();
    expect(parseBoundary(JSON.stringify({ type: "Point", coordinates: [35.5, 33.9] }))).toBeUndefined();
    expect(parseBoundary(JSON.stringify({ type: "Polygon", coordinates: [] }))).toBeUndefined();
  });
});
