import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../entities/activity.js';
import fixture from './__fixtures__/activity-series.json' with { type: 'json' };
import {
  maskSeries,
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  TRACE_THUMBNAIL_MAX_POINTS,
  traceEnds,
  traceThumbnail,
  visibleTraceParts,
  type ActivitySeries,
  type SeriesRecording,
  type TraceEnds,
} from './activitySeries.js';
import { distanceMeters } from './homeZone.js';

/** La fixture est partagée avec le mobile : elle fixe le contrat à l'identique des deux côtés. */
const recording: SeriesRecording = fixture.recording;
const coordinates = fixture.coordinates.map(([longitude, latitude]): CoordinatePair => [longitude, latitude]);
const ends = traceEnds(coordinates);

describe('série d’une sortie (fixture commune avec le mobile)', () => {
  it('suit les points retenus par les segments, sans compter les pauses ni les coupures', () => {
    expect(roundSeries(seriesFromRecording(recording))).toEqual(fixture.expected.series);
  });

  it('masque le départ et l’arrivée sans toucher aux statistiques', () => {
    const masked = roundSeries(maskSeries(seriesFromRecording(recording), ends, fixture.radiusMeters));
    expect(masked).toEqual(fixture.expected.maskedSeries);
  });

  it('construit la série d’un tracé sans horodatage', () => {
    expect(roundSeries(seriesFromCoordinates(coordinates))).toEqual(fixture.expected.coordinatesSeries);
    const masked = roundSeries(maskSeries(seriesFromCoordinates(coordinates), ends, fixture.radiusMeters));
    expect(masked).toEqual(fixture.expected.maskedCoordinatesSeries);
  });
});

describe('cas limites', () => {
  const sample = (timestampMs: number, longitude: number) => ({
    latitude: 49.9,
    longitude,
    timestampMs,
    altitudeMeters: null,
    speedMetersPerSecond: null,
  });

  const portion = (points: CoordinatePair[]): ActivitySeries => [
    points.map(([longitude, latitude], index) => [index, index * 10, null, null, longitude, latitude]),
  ];

  it('ignore un indice absent et un segment de moins de deux points', () => {
    const series = seriesFromRecording({
      samples: [sample(1000, 2.3), sample(2000, 2.3001)],
      segments: [{ sampleIndices: [0, 1, 7] }, { sampleIndices: [1] }],
    });
    expect(series).toHaveLength(1);
    expect(series[0]).toHaveLength(2);
    expect(series[0][1][0]).toBe(1);
  });

  it('ne fait jamais reculer le temps', () => {
    const series = seriesFromRecording({
      samples: [sample(5000, 2.3), sample(4000, 2.3001)],
      segments: [{ sampleIndices: [0, 1] }],
    });
    expect(series[0][1][0]).toBe(0);
  });

  it('un tracé de moins de deux points ne donne aucune série', () => {
    expect(seriesFromCoordinates([])).toEqual([]);
    expect(seriesFromCoordinates([[2.3, 49.9]])).toEqual([]);
    expect(traceEnds([])).toBeNull();
  });

  it('sans rayon ou sans extrémités, rien n’est masqué', () => {
    const series = portion([
      [2.3, 49.9],
      [2.31, 49.9],
    ]);
    const bothEnds: TraceEnds = { start: [2.3, 49.9], end: [2.31, 49.9] };
    expect(maskSeries(series, bothEnds, 0)).toEqual(series);
    expect(maskSeries(series, null, 200)).toEqual(series);
  });

  it('un point exactement au rayon reste visible ; en deçà, il est masqué', () => {
    const series = portion([
      [2.3, 49.9],
      [2.3, 49.9009],
    ]);
    const sameEnds: TraceEnds = { start: [2.3, 49.9], end: [2.3, 49.9] };
    const meters = distanceMeters({ longitude: 2.3, latitude: 49.9 }, { longitude: 2.3, latitude: 49.9009 });
    const masked = maskSeries(series, sameEnds, meters);
    expect(masked[0][0].slice(4)).toEqual([null, null]);
    expect(masked[0][1].slice(4)).toEqual([2.3, 49.9009]);
    expect(maskSeries(series, sameEnds, meters + 0.01)[0][1].slice(4)).toEqual([null, null]);
  });
});

describe('vignette du tracé (fil des amis)', () => {
  const ORIGIN: CoordinatePair = [2.3, 49.9];

  /** Pas vers l'est d'environ 7,2 m à cette latitude. */
  const STEP_DEGREES = 0.0001;

  const eastward = (count: number, from: CoordinatePair = ORIGIN): CoordinatePair[] =>
    Array.from({ length: count }, (_, index) => [from[0] + index * STEP_DEGREES, from[1]]);

  const meters = (a: CoordinatePair, b: CoordinatePair) =>
    distanceMeters({ longitude: a[0], latitude: a[1] }, { longitude: b[0], latitude: b[1] });

  const pointCount = (parts: CoordinatePair[][]) => parts.reduce((total, part) => total + part.length, 0);

  /** Plus courte distance entre un point visible et le départ ou l'arrivée. */
  const closestToEnds = (parts: CoordinatePair[][], coordinates: CoordinatePair[]) => {
    const start = coordinates[0];
    const end = coordinates[coordinates.length - 1];
    return Math.min(...parts.flat().map((point) => Math.min(meters(point, start), meters(point, end))));
  };

  it('retire les points proches du départ et de l’arrivée, sans toucher au milieu', () => {
    const coordinates = eastward(300);
    const parts = visibleTraceParts(coordinates, 200);

    expect(parts).toHaveLength(1);
    expect(closestToEnds(parts, coordinates)).toBeGreaterThanOrEqual(200);
    // Seuls les points à moins de 200 m disparaissent : environ 28 à chaque bout.
    expect(parts[0].length).toBeGreaterThan(240);
    expect(parts[0]).toEqual(coordinates.slice(coordinates.indexOf(parts[0][0]), coordinates.indexOf(parts[0].at(-1)!) + 1));
  });

  it('coupe le tracé quand il repasse près du départ', () => {
    const outward = eastward(140);
    const back = [...outward].reverse().slice(1, 126);
    const north = Array.from({ length: 150 }, (_, index): CoordinatePair => [
      back.at(-1)![0],
      ORIGIN[1] + (index + 1) * STEP_DEGREES,
    ]);
    const coordinates = [...outward, ...back, ...north];

    const parts = visibleTraceParts(coordinates, 200);

    expect(parts).toHaveLength(2);
    expect(closestToEnds(parts, coordinates)).toBeGreaterThanOrEqual(200);
  });

  it('rayon de 0 : le tracé entier reste visible', () => {
    const coordinates = eastward(50);
    expect(visibleTraceParts(coordinates, 0)).toEqual([coordinates]);
  });

  it('sans tracé ou entièrement masqué : aucune vignette', () => {
    expect(visibleTraceParts([], 200)).toEqual([]);
    expect(traceThumbnail(visibleTraceParts([], 200))).toBeNull();
    // 40 points sur environ 280 m : chacun est à moins de 200 m d'un bout.
    expect(traceThumbnail(visibleTraceParts(eastward(40), 200))).toBeNull();
  });

  it('arrondit les positions à 5 décimales', () => {
    const thumbnail = traceThumbnail([[[2.123456789, 49.987654321], [2.2, 49.9]]]);
    expect(thumbnail).toEqual([[[2.12346, 49.98765], [2.2, 49.9]]]);
  });

  it(`plafonne la vignette à ${TRACE_THUMBNAIL_MAX_POINTS} points en gardant les extrémités de chaque partie`, () => {
    const long = eastward(1000);
    const short = eastward(500, [2.5, 49.95]);
    const thumbnail = traceThumbnail([long, short]);

    expect(thumbnail).not.toBeNull();
    expect(pointCount(thumbnail!)).toBeLessThanOrEqual(TRACE_THUMBNAIL_MAX_POINTS);
    expect(thumbnail!.map((part) => [part[0], part.at(-1)])).toEqual(
      traceThumbnail([
        [long[0], long.at(-1)!],
        [short[0], short.at(-1)!],
      ]),
    );
    // Part proportionnelle : la partie deux fois plus longue garde deux fois plus de points.
    expect(thumbnail![0].length).toBeGreaterThan(1.9 * thumbnail![1].length);
  });

  it('trop de parties pour deux points chacune : seules les plus longues restent, dans l’ordre', () => {
    const parts = Array.from({ length: 100 }, (_, index) =>
      eastward(index % 10 === 0 ? 12 : 3, [2.3 + index * 0.01, 49.9]),
    );
    const thumbnail = traceThumbnail(parts, 20);

    expect(thumbnail).not.toBeNull();
    expect(pointCount(thumbnail!)).toBeLessThanOrEqual(20);
    // Les dix parties de 12 points passent avant celles de 3 points.
    expect(thumbnail!.map((part) => part[0][0])).toEqual(
      Array.from({ length: 10 }, (_, index) => Math.round((2.3 + index * 10 * 0.01) * 1e5) / 1e5),
    );
  });

  it('écarte les parties d’un seul point, impossibles à dessiner', () => {
    expect(traceThumbnail([[ORIGIN]])).toBeNull();
    expect(traceThumbnail([[ORIGIN], eastward(2)])).toEqual([
      [
        [2.3, 49.9],
        [2.3001, 49.9],
      ],
    ]);
  });
});
