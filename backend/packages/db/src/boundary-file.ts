import { boundarySchema, type Boundary } from '@nit/shared';

/**
 * BOUNDARY FILES
 *
 * Open-data portals and GIS tools export an outline as GeoJSON: a geometry, one Feature,
 * or a FeatureCollection that often holds every municipality of the country. This turns
 * such a file into the outline of one municipality, as the platform stores it.
 *
 * It checks the form only. Whether the outline crosses itself is asked of PostGIS
 * (`isValidBoundary`), and whether it is the municipality's real extent is for a person:
 * Lebanese cadastral zones are not municipalities.
 */

export class BoundaryFileError extends Error {
  override readonly name = 'BoundaryFileError';
}

export interface BoundaryFileOptions {
  /** Keep the features whose property has this value, compared as text, case ignored. */
  where?: { property: string; value: string };
}

export interface BoundaryFromFile {
  /** Always a MultiPolygon, with [longitude, latitude] and nothing else per point. */
  boundary: Extract<Boundary, { type: 'MultiPolygon' }>;
  /** The features it was made from. */
  features: number;
  polygons: number;
  points: number;
}

type Polygon = unknown[][];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The polygons of one geometry. Lines and points are not an area. */
function polygonsOf(geometry: unknown): Polygon[] {
  if (!isObject(geometry)) throw new BoundaryFileError('A feature has no geometry');
  if (geometry.type === 'Polygon') return [geometry.coordinates as Polygon];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates as Polygon[];
  throw new BoundaryFileError(
    `An outline is a Polygon or a MultiPolygon; the file has a ${String(geometry.type)}`,
  );
}

/** The geometries to join: of the file itself, or of the features that are chosen. */
function geometriesOf(json: unknown, where: BoundaryFileOptions['where']): unknown[] {
  if (!isObject(json) || typeof json.type !== 'string') {
    throw new BoundaryFileError('The file is not GeoJSON: it has no "type"');
  }
  if (json.type === 'Polygon' || json.type === 'MultiPolygon') {
    if (!where) return [json];
    throw new BoundaryFileError(
      `The file is one outline without properties: ${where.property} cannot be checked`,
    );
  }
  // One feature is chosen like one of many: a file of another municipality is refused.
  if (json.type === 'Feature') {
    return geometriesOf({ type: 'FeatureCollection', features: [json] }, where);
  }
  if (json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
    throw new BoundaryFileError(
      `The file is not GeoJSON an outline can be read from: ${json.type}`,
    );
  }

  const features = json.features.filter(isObject);
  const propertiesOf = (feature: Record<string, unknown>) =>
    isObject(feature.properties) ? feature.properties : {};
  if (where) {
    const wanted = where.value.trim().toLowerCase();
    const chosen = features.filter(
      (feature) =>
        String(propertiesOf(feature)[where.property] ?? '')
          .trim()
          .toLowerCase() === wanted,
    );
    if (chosen.length === 0) {
      throw new BoundaryFileError(
        `No feature has ${where.property} = ${where.value} (${features.length} features in the file)`,
      );
    }
    return chosen.map((feature) => feature.geometry);
  }
  if (features.length !== 1) {
    const names = [...new Set(features.flatMap((feature) => Object.keys(propertiesOf(feature))))];
    throw new BoundaryFileError(
      `The file holds ${features.length} features. Choose by a property: ${names.sort().join(', ') || 'it has none'}`,
    );
  }
  return [features[0]?.geometry];
}

/** [longitude, latitude]: some tools add the altitude as a third number. */
const withoutAltitude = (polygon: Polygon): Polygon =>
  Array.isArray(polygon)
    ? polygon.map((ring) =>
        Array.isArray(ring)
          ? ring.map((point) => (Array.isArray(point) ? point.slice(0, 2) : point))
          : ring,
      )
    : polygon;

export function boundaryFromGeoJson(
  json: unknown,
  options: BoundaryFileOptions = {},
): BoundaryFromFile {
  const geometries = geometriesOf(json, options.where);
  const polygons = geometries.flatMap(polygonsOf).map(withoutAltitude);

  const parsed = boundarySchema.safeParse({ type: 'MultiPolygon', coordinates: polygons });
  if (!parsed.success) {
    // The first few are enough: one wrong ring can fail at every point.
    const reasons = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
    throw new BoundaryFileError(`Not a usable outline:\n${reasons.join('\n')}`);
  }
  return {
    boundary: parsed.data as BoundaryFromFile['boundary'],
    features: geometries.length,
    polygons: polygons.length,
    points: polygons.flat(2).length,
  };
}
