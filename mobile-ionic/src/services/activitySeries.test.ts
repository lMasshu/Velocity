import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRIVACY_RADIUS_METERS,
  PRIVACY_RADII_METERS,
  roundSeries,
  seriesFromCoordinates,
  seriesFromRecording,
  type SeriesRecording,
} from "./activitySeries";
import type { LngLat } from "./geo";

/**
 * Fixture partagée avec l'API : elle fixe le contrat à l'identique des deux côtés. Elle est
 * lue au lancement du test et non importée : le build Docker du front ne copie que
 * `mobile-ionic/`, et son `tsc` ne doit pas dépendre d'un fichier de l'API.
 */
const FIXTURE_PATH = path.resolve(
  __dirname,
  "../../../apps/api/src/core/services/__fixtures__/activity-series.json",
);

const EXPECTED_SERIES = ["series", "coordinatesSeries"] as const;

interface SeriesFixture {
  recording: SeriesRecording;
  coordinates: LngLat[];
  expected: Record<(typeof EXPECTED_SERIES)[number], unknown[]>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number";
const isNumberOrNull = (value: unknown) => value === null || isNumber(value);

const isPair = (value: unknown): value is LngLat =>
  isList(value) &&
  value.length === 2 &&
  isNumber(value[0]) &&
  isNumber(value[1]);

const isSample = (
  value: unknown,
): value is SeriesRecording["samples"][number] =>
  isRecord(value) &&
  isNumber(value.latitude) &&
  isNumber(value.longitude) &&
  isNumber(value.timestampMs) &&
  isNumberOrNull(value.altitudeMeters) &&
  isNumberOrNull(value.speedMetersPerSecond);

const isSegment = (
  value: unknown,
): value is SeriesRecording["segments"][number] =>
  isRecord(value) &&
  isList(value.sampleIndices) &&
  value.sampleIndices.every(isNumber);

function isSeriesFixture(value: unknown): value is SeriesFixture {
  if (
    !isRecord(value) ||
    !isRecord(value.recording) ||
    !isRecord(value.expected)
  ) {
    return false;
  }
  const recording = value.recording;
  const expected = value.expected;
  return (
    isList(value.coordinates) &&
    value.coordinates.every(isPair) &&
    isList(recording.samples) &&
    recording.samples.every(isSample) &&
    isList(recording.segments) &&
    recording.segments.every(isSegment) &&
    EXPECTED_SERIES.every((key) => isList(expected[key]))
  );
}

function readFixture(): SeriesFixture {
  const value: unknown = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
  if (!isSeriesFixture(value)) throw new Error("Fixture de série illisible.");
  return value;
}

const fixture = readFixture();
const { recording, coordinates } = fixture;

describe("série d’une sortie (fixture commune avec l’API)", () => {
  it("suit les points retenus par les segments, sans compter les pauses ni les coupures", () => {
    expect(roundSeries(seriesFromRecording(recording))).toEqual(
      fixture.expected.series,
    );
  });

  it("construit la série d’un tracé sans horodatage", () => {
    expect(roundSeries(seriesFromCoordinates(coordinates))).toEqual(
      fixture.expected.coordinatesSeries,
    );
  });
});

describe("rayons de masquage", () => {
  it("propose les mêmes rayons que l’API, 200 m par défaut", () => {
    expect(PRIVACY_RADII_METERS).toEqual([0, 100, 200, 500, 1000]);
    expect(DEFAULT_PRIVACY_RADIUS_METERS).toBe(200);
  });
});

describe("cas limites", () => {
  const sample = (timestampMs: number, longitude: number) => ({
    latitude: 49.9,
    longitude,
    timestampMs,
    altitudeMeters: null,
    speedMetersPerSecond: null,
  });

  it("ignore un indice absent et un segment de moins de deux points", () => {
    const series = seriesFromRecording({
      samples: [sample(1000, 2.3), sample(2000, 2.3001)],
      segments: [{ sampleIndices: [0, 1, 7] }, { sampleIndices: [1] }],
    });
    expect(series).toHaveLength(1);
    expect(series[0]).toHaveLength(2);
    expect(series[0][1][0]).toBe(1);
  });

  it("ne fait jamais reculer le temps", () => {
    const series = seriesFromRecording({
      samples: [sample(5000, 2.3), sample(4000, 2.3001)],
      segments: [{ sampleIndices: [0, 1] }],
    });
    expect(series[0][1][0]).toBe(0);
  });

  it("lit une altitude ou une vitesse absente comme null", () => {
    const series = seriesFromRecording({
      samples: [
        { latitude: 49.9, longitude: 2.3, timestampMs: 1000 },
        {
          latitude: 49.9,
          longitude: 2.3001,
          timestampMs: 2000,
          altitudeMeters: 31,
          speedMetersPerSecond: 2.5,
        },
      ],
      segments: [{ sampleIndices: [0, 1] }],
    });
    expect(series[0][0].slice(2, 4)).toEqual([null, null]);
    expect(series[0][1].slice(2, 4)).toEqual([31, 2.5]);
  });

  it("un tracé de moins de deux points ne donne aucune série", () => {
    expect(seriesFromCoordinates([])).toEqual([]);
    expect(seriesFromCoordinates([[2.3, 49.9]])).toEqual([]);
  });
});
