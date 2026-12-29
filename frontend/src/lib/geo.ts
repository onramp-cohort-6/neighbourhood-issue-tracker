export type LatLng = { lat: number; lng: number };

/** Where a map opens when there is nothing to show yet: the middle of Lebanon. */
export const defaultCenter: LatLng = { lat: 33.89, lng: 35.75 };
export const DEFAULT_ZOOM = 9;
export const PIN_ZOOM = 17;

/** Roughly Lebanon, so the map cannot be dragged to the other side of the world. */
export const lebanonBounds: [[number, number], [number, number]] = [[32.9, 34.9], [34.8, 36.8]];
export const isInLebanon = ({ lat, lng }: LatLng) => lat > 32.9 && lat < 34.8 && lng > 34.9 && lng < 36.8;

export const tileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const tileAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export const formatCoords = ({ lat, lng }: LatLng) => `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
