import { BOUNDARY_MAX_POINTS } from '@nit/shared';
import { describe, expect, it } from 'vitest';
import { BoundaryFileError, boundaryFromGeoJson } from './boundary-file.js';

/** A closed square ring, one degree wide, starting at (lng, lat). */
const square = (lng: number, lat: number, extra: number[] = []) => [
  [lng, lat, ...extra],
  [lng + 1, lat, ...extra],
  [lng + 1, lat + 1, ...extra],
  [lng, lat + 1, ...extra],
  [lng, lat, ...extra],
];
const polygon = (lng: number, lat: number) => ({
  type: 'Polygon',
  coordinates: [square(lng, lat)],
});
const feature = (geometry: unknown, properties: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties,
  geometry,
});
const collection = (...features: unknown[]) => ({ type: 'FeatureCollection', features });

describe('boundaryFromGeoJson', () => {
  it('reads a Polygon as an outline of one part', () => {
    expect(boundaryFromGeoJson(polygon(35, 33))).toEqual({
      boundary: { type: 'MultiPolygon', coordinates: [[square(35, 33)]] },
      features: 1,
      polygons: 1,
      points: 5,
    });
  });

  it('reads a MultiPolygon, a Feature, and a collection of one feature the same way', () => {
    const multi = { type: 'MultiPolygon', coordinates: [[square(35, 33)], [square(37, 33)]] };
    const expected = { boundary: multi, features: 1, polygons: 2, points: 10 };

    expect(boundaryFromGeoJson(multi)).toEqual(expected);
    expect(boundaryFromGeoJson(feature(multi))).toEqual(expected);
    expect(boundaryFromGeoJson(collection(feature(multi)))).toEqual(expected);
  });

  it('drops the altitude some tools write as a third number', () => {
    const withAltitude = { type: 'Polygon', coordinates: [square(35, 33, [120.5])] };

    expect(boundaryFromGeoJson(withAltitude).boundary.coordinates).toEqual([[square(35, 33)]]);
  });

  const lebanon = collection(
    feature(polygon(35, 33), { NAME_EN: 'Jounieh', PCODE: 31001 }),
    feature(polygon(36, 33), { NAME_EN: 'Zahle', PCODE: 52001 }),
    // One municipality in two parts, as two features.
    feature(polygon(38, 33), { NAME_EN: 'Zahle', PCODE: 52001 }),
  );

  it('refuses a file of several features until one is chosen, and names what can be chosen by', () => {
    expect(() => boundaryFromGeoJson(lebanon)).toThrow(BoundaryFileError);
    expect(() => boundaryFromGeoJson(lebanon)).toThrow(/3 features.*NAME_EN, PCODE/s);
  });

  it('chooses the features whose property has the value, whatever its case or type', () => {
    const byName = boundaryFromGeoJson(lebanon, {
      where: { property: 'NAME_EN', value: 'jounieh' },
    });
    expect(byName).toMatchObject({ features: 1, polygons: 1 });
    expect(byName.boundary.coordinates).toEqual([[square(35, 33)]]);

    const byCode = boundaryFromGeoJson(lebanon, { where: { property: 'PCODE', value: '31001' } });
    expect(byCode.boundary).toEqual(byName.boundary);
  });

  it('checks the property of a file that is one feature, and refuses to skip the check', () => {
    const zahle = feature(polygon(36, 33), { NAME_EN: 'Zahle' });
    const where = (value: string) => ({ where: { property: 'NAME_EN', value } });

    expect(boundaryFromGeoJson(zahle, where('Zahle'))).toMatchObject({ features: 1 });
    expect(() => boundaryFromGeoJson(zahle, where('Jounieh'))).toThrow(/No feature/);
    expect(() => boundaryFromGeoJson(polygon(36, 33), where('Zahle'))).toThrow(/NAME_EN/);
  });

  it('joins the parts when several features are chosen', () => {
    const zahle = boundaryFromGeoJson(lebanon, { where: { property: 'NAME_EN', value: 'Zahle' } });

    expect(zahle).toMatchObject({ features: 2, polygons: 2, points: 10 });
    expect(zahle.boundary.coordinates).toEqual([[square(36, 33)], [square(38, 33)]]);
  });

  it.each([
    ['no feature has the value', lebanon, { property: 'NAME_EN', value: 'Tyre' }, /No feature/],
    [
      'a chosen feature is not an area',
      collection(feature({ type: 'Point', coordinates: [35, 33] })),
      undefined,
      /Point/,
    ],
    ['it is not GeoJSON', { hello: 'world' }, undefined, /not GeoJSON/],
    ['it is not an object at all', 'a string', undefined, /not GeoJSON/],
    ['a feature has no geometry', collection(feature(null)), undefined, /no geometry/],
    [
      'a ring does not end where it starts',
      { type: 'Polygon', coordinates: [square(35, 33).slice(0, 4)] },
      undefined,
      /ring/i,
    ],
    [
      'a coordinate is not a number',
      {
        type: 'Polygon',
        coordinates: [
          [
            ['35', '33'],
            [36, 33],
            [36, 34],
            ['35', '33'],
          ],
        ],
      },
      undefined,
      /number/i,
    ],
    [
      'a longitude is outside the globe',
      {
        type: 'Polygon',
        coordinates: [
          [
            [535, 33],
            [536, 33],
            [536, 34],
            [535, 33],
          ],
        ],
      },
      undefined,
      /./,
    ],
  ])('refuses a file when %s', (_case, json, where, message) => {
    const read = () => boundaryFromGeoJson(json, where ? { where } : {});
    expect(read).toThrow(BoundaryFileError);
    expect(read).toThrow(message);
  });

  it('refuses an outline with more points than the platform takes', () => {
    const ring = Array.from({ length: BOUNDARY_MAX_POINTS + 1 }, (_, index) => [
      35 + Math.cos(index) * 0.1,
      33 + Math.sin(index) * 0.1,
    ]);
    ring.push(ring[0] as number[]);

    expect(() => boundaryFromGeoJson({ type: 'Polygon', coordinates: [ring] })).toThrow(
      /too many points/i,
    );
  });
});
