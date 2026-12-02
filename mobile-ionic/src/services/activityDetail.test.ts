import { expect, it } from "vitest";
import { analyzeRecording, isActivityDetail } from "./activityDetail";

it("interpole le premier kilomètre et le dernier passage sans relier deux segments séparés", () => {
  const sample = (longitude: number, timestampMs: number) => ({
    longitude,
    latitude: 0,
    timestampMs,
    source: "gps" as const,
  });
  const { tracks, splits, measurements } = analyzeRecording({
    samples: [
      { ...sample(0, 0), altitudeMeters: -12, speedMetersPerSecond: null },
      sample(0.006, 60000),
      { ...sample(1, 3600000), altitudeMeters: 24, speedMetersPerSecond: 4.2 },
      sample(1.006, 3660000),
    ],
    segments: [{ sampleIndices: [0, 1] }, { sampleIndices: [2, 3] }],
    activeDurationMs: 120000,
    elapsedDurationMs: 3660000,
  });
  expect(tracks).toHaveLength(2);
  expect(measurements).toEqual({ lowest: -12, highest: 24, fastest: 4.2 });
  expect(splits).toHaveLength(2);
  expect(splits[0].meters).toBe(1000);
  expect(splits[0].seconds).toBeCloseTo(89.93, 1);
  expect(splits[1].meters).toBeCloseTo(334.34, 1);
  expect(splits[0].seconds + splits[1].seconds).toBeCloseTo(120);
});

it("refuse les coordonnées et les index de relevés invalides reçus de l’API", () => {
  const activity = {
    id: "id",
    playerId: "joueur",
    activityType: "run",
    startedAt: "2026-11-17",
    endedAt: "2026-11-17",
    distanceMeters: 0,
    durationSeconds: 0,
    elevationGainMeters: 0,
    coordinates: [],
  };
  expect(isActivityDetail(activity)).toBe(true);
  expect(isActivityDetail({ ...activity, activityType: "trail" })).toBe(true);
  expect(isActivityDetail({ ...activity, coordinates: [[2, 100]] })).toBe(
    false,
  );
  expect(
    isActivityDetail({
      ...activity,
      recording: {
        samples: [],
        segments: [{ sampleIndices: [0] }],
        elapsedDurationMs: 0,
        activeDurationMs: 0,
      },
    }),
  ).toBe(false);
});
