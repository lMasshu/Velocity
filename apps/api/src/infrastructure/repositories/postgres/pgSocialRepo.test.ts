import { describe, expect, it } from 'vitest';
import { traceFromGeoJson } from './pgSocialRepo.js';

/** Lecture de la vignette rendue par ST_AsGeoJSON, sans base de données. */
describe('vignette lue en base (GeoJSON)', () => {
  const line = [
    [2.29581, 49.8941],
    [2.29612, 49.89415],
  ];
  const otherLine = [
    [2.3, 49.9],
    [2.301, 49.901],
  ];

  it('accepte une ligne, plusieurs lignes ou une collection de lignes', () => {
    expect(traceFromGeoJson(JSON.stringify({ type: 'LineString', coordinates: line }))).toEqual([line]);
    expect(traceFromGeoJson(JSON.stringify({ type: 'MultiLineString', coordinates: [line, otherLine] }))).toEqual([
      line,
      otherLine,
    ]);
    expect(
      traceFromGeoJson(
        JSON.stringify({
          type: 'GeometryCollection',
          geometries: [
            { type: 'LineString', coordinates: line },
            { type: 'MultiLineString', coordinates: [otherLine] },
          ],
        }),
      ),
    ).toEqual([line, otherLine]);
  });

  it('sans tracé ou géométrie vide : aucune vignette', () => {
    expect(traceFromGeoJson(null)).toBeNull();
    expect(traceFromGeoJson('{"type":"LineString","coordinates":[]}')).toBeNull();
    expect(traceFromGeoJson('{"type":"MultiLineString","coordinates":[]}')).toBeNull();
    expect(traceFromGeoJson('{"type":"GeometryCollection","geometries":[]}')).toBeNull();
  });

  it('géométrie inattendue ou JSON invalide : aucune vignette plutôt qu’une erreur', () => {
    expect(traceFromGeoJson('{"type":"Point","coordinates":[2.3,49.9]}')).toBeNull();
    expect(traceFromGeoJson('{"type":"LineString","coordinates":[["2.3","49.9"],[2.31,49.9]]}')).toBeNull();
    expect(
      traceFromGeoJson('{"type":"GeometryCollection","geometries":[{"type":"Point","coordinates":[2.3,49.9]}]}'),
    ).toBeNull();
    expect(traceFromGeoJson('pas du JSON')).toBeNull();
  });

  it('plafonne et arrondit comme le dépôt en mémoire', () => {
    const long = Array.from({ length: 400 }, (_, index) => [2.3 + index * 0.0000123456, 49.9]);
    const trace = traceFromGeoJson(JSON.stringify({ type: 'LineString', coordinates: long }));

    expect(trace).not.toBeNull();
    expect(trace!.flat().length).toBeLessThanOrEqual(150);
    expect(trace!.flat().every(([longitude]) => Number(longitude.toFixed(5)) === longitude)).toBe(true);
  });
});
