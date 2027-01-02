import type { Boundary } from "./api/types";
import type { LatLng } from "./geo";

/** GeoJSON wants longitude first and a ring that ends where it starts. */
export function toBoundary(points: LatLng[]): Boundary | undefined {
  if (points.length < 3) return undefined;
  const ring = points.map(({ lat, lng }) => [lng, lat]);
  return { type: "Polygon", coordinates: [[...ring, ring[0]]] };
}

/** One outline as Leaflet takes it: parts, rings, corners with latitude first. */
export type LatLngs = [number, number][][][];

/** A stored outline (GeoJSON, longitude first) as Leaflet draws it. */
export function toLatLngs(outline: { coordinates: number[][][][] }): LatLngs {
  return outline.coordinates.map(part => part.map(ring => ring.map(([lng, lat]) => [lat, lng] as [number, number])));
}

/** Reads a pasted GeoJSON polygon, alone or inside a Feature or a FeatureCollection. */
export function parseBoundary(text: string): Boundary | undefined {
  try {
    let value = JSON.parse(text);
    if (value?.type === "FeatureCollection") value = value.features?.[0];
    if (value?.type === "Feature") value = value.geometry;
    if ((value?.type === "Polygon" || value?.type === "MultiPolygon") && Array.isArray(value.coordinates) && value.coordinates.length > 0) return { type: value.type, coordinates: value.coordinates };
  } catch { /* Not JSON. */ }
  return undefined;
}
