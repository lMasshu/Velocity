import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../entities/activity.js';
import fixture from './__fixtures__/activity-series.json' with { type: 'json' };
import { roundSeries, seriesFromCoordinates, seriesFromRecording, type SeriesRecording } from './activitySeries.js';

/** La fixture est partagée avec le mobile : elle fixe le contrat à l'identique des deux côtés. */
const recording: SeriesRecording = fixture.recording;
const coordinates = fixture.coordinates.map(([longitude, latitude]): CoordinatePair => [longitude, latitude]);

describe('série d’une sortie (fixture commune avec le mobile)', () => {
  it('suit les points retenus par les segments, sans compter les pauses ni les coupures', () => {
    expect(roundSeries(seriesFromRecording(recording))).toEqual(fixture.expected.series);
  });

  it('construit la série d’un tracé sans horodatage', () => {
    expect(roundSeries(seriesFromCoordinates(coordinates))).toEqual(fixture.expected.coordinatesSeries);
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
  });
});
