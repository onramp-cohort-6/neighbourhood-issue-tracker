import { z } from 'zod';

/** WGS 84 point. Coerced, so the same schema validates query strings and JSON bodies. */
export const latLngSchema = z.object({
  lat: z.coerce.number().min(-90).max(90).describe('Latitude in decimal degrees (WGS 84).'),
  lng: z.coerce.number().min(-180).max(180).describe('Longitude in decimal degrees (WGS 84).'),
});
export type LatLng = z.infer<typeof latLngSchema>;

export const LOCATION_SOURCES = ['exif', 'gps', 'pin'] as const;
export type LocationSource = (typeof LOCATION_SOURCES)[number];
