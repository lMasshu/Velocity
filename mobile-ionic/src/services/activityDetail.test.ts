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

it("accepte ce que voient les abonnés d’une sortie envoyée, absent tant qu’elle attend l’envoi", () => {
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
  for (const followerTrace of [
    null,
    [],
    [
      [
        [2.3, 49.9],
        [2.31, 49.91],
      ],
    ],
  ]) {
    expect(isActivityDetail({ ...activity, followerTrace })).toBe(true);
  }
  for (const followerTrace of [200, "trace", [[2.3, 49.9]], [[[2.3, 95]]]]) {
    expect(isActivityDetail({ ...activity, followerTrace })).toBe(false);
  }
});
