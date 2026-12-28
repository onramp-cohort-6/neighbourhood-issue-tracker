/**
 * HAZARDS
 *
 * What makes a problem dangerous, as codes. The model lists the ones it sees in a
 * report; the backend's priority score reads them. The frontend translates the codes.
 */
export const HAZARDS = [
  'traffic_hazard',
  'pedestrian_hazard',
  'electrical',
  'flooding',
  'fire_risk',
  'health_sanitation',
  'structural',
  'blocked_access',
] as const;
export type Hazard = (typeof HAZARDS)[number];
