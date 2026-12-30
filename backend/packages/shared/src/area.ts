import { z } from 'zod';
import { boundarySchema } from './accounts.js';
import { idSchema } from './ids.js';
import { localizedTextSchema } from './locale.js';

/**
 * AREAS
 *
 * A named part of a municipality: a neighbourhood, a market, a stretch of coast. Its
 * managers draw each one on the map. An issue is in every area whose outline covers its
 * point; nothing is stored on the issue, so redrawing an area changes at once which
 * issues are in it. Areas may overlap (a street inside a neighbourhood): where one name
 * is needed, it is the smallest area that covers the point.
 */

/** An area's name is said in a sentence of the weekly digest, so it stays short. */
export const AREA_NAME_MAX_LENGTH = 120;
/** A hand-drawn outline has tens of corners; the whole list is sent to every map. */
export const AREA_MAX_POINTS = 1_000;
export const AREAS_PER_MUNICIPALITY_MAX = 100;

const areaNameSchema = localizedTextSchema.refine(
  (name) => Object.values(name).every((text) => (text ?? '').length <= AREA_NAME_MAX_LENGTH),
  {
    message: `An area name has at most ${AREA_NAME_MAX_LENGTH} characters`,
    params: { code: 'TOO_BIG', maximum: AREA_NAME_MAX_LENGTH },
  },
);

const areaBoundarySchema = boundarySchema.refine(
  (shape) =>
    (shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates).flat(2).length <=
    AREA_MAX_POINTS,
  {
    message: 'The outline has too many points',
    params: { code: 'TOO_BIG', maximum: AREA_MAX_POINTS },
  },
);

export const areaSchema = z.object({
  id: idSchema('area'),
  name: localizedTextSchema,
  boundary: z
    .object({
      type: z.literal('MultiPolygon'),
      coordinates: z.array(z.array(z.array(z.tuple([z.number(), z.number()])))),
    })
    .describe('The outline as GeoJSON, coordinates as [longitude, latitude].'),
});
export type Area = z.infer<typeof areaSchema>;

export const createAreaBodySchema = z
  .object({
    name: areaNameSchema.describe('In the languages you have. Names are not machine-translated.'),
    boundary: areaBoundarySchema,
  })
  .strict();
export type CreateAreaBody = z.output<typeof createAreaBodySchema>;

export const updateAreaBodySchema = z
  .object({
    name: areaNameSchema.optional().describe('Only the languages to rewrite. The others stay.'),
    boundary: areaBoundarySchema.optional().describe('The whole new outline.'),
  })
  .strict()
  .refine((body) => body.name !== undefined || body.boundary !== undefined, {
    message: 'Send name, boundary or both',
    params: { code: 'REQUIRED' },
  });
export type UpdateAreaBody = z.output<typeof updateAreaBodySchema>;

export const areaIdParamsSchema = z.object({ areaId: idSchema('area') }).strict();
export const areaRemovedSchema = z.object({ removed: z.literal(true) });
