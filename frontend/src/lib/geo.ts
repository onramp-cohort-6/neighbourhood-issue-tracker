import type { Municipality } from "./issues";

export type LatLng = { lat: number; lng: number };

/** Where each municipality's map opens. */
export const municipalityCenter: Record<Municipality, LatLng> = {
  beirut: { lat: 33.8938, lng: 35.5018 },
  byblos: { lat: 34.1231, lng: 35.6511 },
  jounieh: { lat: 33.9808, lng: 35.6178 },
  tripoli: { lat: 34.4367, lng: 35.8497 },
  sidon: { lat: 33.5631, lng: 35.3689 },
};

export const DEFAULT_ZOOM = 13;
export const PIN_ZOOM = 17;

/** Roughly Lebanon, so the map cannot be dragged to the other side of the world. */
export const lebanonBounds: [[number, number], [number, number]] = [[32.9, 34.9], [34.8, 36.8]];

export const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const tileAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export const formatCoords = ({ lat, lng }: LatLng) => `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
