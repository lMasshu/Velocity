import { expect, it } from "vitest";
import { isActivityDetail } from "./activityDetail";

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

it("accepte le rayon de masquage d’une sortie envoyée, absent tant qu’elle attend l’envoi", () => {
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
  expect(isActivityDetail({ ...activity, privacyRadiusMeters: 0 })).toBe(true);
  expect(isActivityDetail({ ...activity, privacyRadiusMeters: 1000 })).toBe(
    true,
  );
  for (const privacyRadiusMeters of [-1, 1001, 12.5, "200", null]) {
    expect(isActivityDetail({ ...activity, privacyRadiusMeters })).toBe(false);
  }
});
