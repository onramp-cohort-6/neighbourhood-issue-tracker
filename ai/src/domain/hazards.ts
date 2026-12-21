/**
 * HAZARDS
 *
 * What makes a problem dangerous, as codes. The model lists the ones it sees in a
 * report; the priority score reads them. The frontend translates the codes.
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

/** The hazards that can kill. One of them lifts an issue to the top of the list. */
export const LIFE_SAFETY_HAZARDS: readonly Hazard[] = [
  'traffic_hazard',
  'electrical',
  'fire_risk',
  'structural',
];
