import { describe, expect, it } from "vitest";
import type {
  ActivityRecording,
  RecordingEvent,
} from "../data/activityRecording";
import { averagePaceMinPerKm } from "./averagePace";

const T0 = 1_700_000_000_000;

/** Enregistrement minimal : seuls les horodatages des points comptés importent. */
function recording(
  events: [RecordingEvent["type"], number][],
  pointSeconds: number[],
): ActivityRecording {
  return {
    version: 1,
    requestedIntervalMs: 1000,
    samples: pointSeconds.map((seconds) => ({
      latitude: 0,
      longitude: 0,
      timestampMs: T0 + seconds * 1000,
      altitudeMeters: null,
      horizontalAccuracyMeters: 5,
      speedMetersPerSecond: null,
      speedSource: null,
      source: "gps",
    })),
    events: events.map(([type, seconds]) => ({
      type,
      timestampMs: T0 + seconds * 1000,
    })),
    segments: [
      { reason: "start", sampleIndices: pointSeconds.map((_, i) => i) },
    ],
    elapsedDurationMs: 0,
    activeDurationMs: 0,
  };
}

describe("averagePaceMinPerKm", () => {
  it("divise le temps jusqu'au dernier point compté par la distance", () => {
    // 2,5 km, dernier point à 13 min 45 s → 5:30 min/km.
    expect(averagePaceMinPerKm(recording([["start", 0]], [0, 825]), 2500)).toBe(
      "5:30",
    );
  });

  it("exclut les pauses", () => {
    // 10 min de pause entre 300 s et 900 s : 600 s actives pour 2 km → 5:00.
    expect(
      averagePaceMinPerKm(
        recording(
          [
            ["start", 0],
            ["pause", 300],
            ["resume", 900],
          ],
          [0, 300, 900, 1200],
        ),
        2000,
      ),
    ).toBe("5:00");
  });

  it("n'affiche rien sous 25 m ou sans point compté", () => {
    expect(averagePaceMinPerKm(recording([["start", 0]], [0, 10]), 24)).toBe(
      "--:--",
    );
    expect(averagePaceMinPerKm(recording([["start", 0]], []), 500)).toBe(
      "--:--",
    );
  });
});
