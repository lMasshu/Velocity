import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient, type ActivitySaveResult } from "./apiClient";
import {
  enqueueActivity,
  enqueueQuest,
  getLocalActivities,
  mergeActivities,
  syncWorkoutOutbox,
} from "./workoutOutbox";

afterEach(() => vi.restoreAllMocks());

it("conserve la course locale après coupure et la fusionne par UUID après réessai", async () => {
  const id = "abfbd63a-f699-4530-b27a-5eed74d998bb";
  const owner = "runner";
  const save = vi
    .spyOn(apiClient, "saveActivity")
    .mockRejectedValueOnce(new TypeError("Network error"))
    .mockResolvedValueOnce({ activityId: id } as ActivitySaveResult);
  await enqueueActivity(owner, id, {
    activityType: "run",
    startedAt: "2026-11-26T12:00:00Z",
    endedAt: "2026-11-26T12:25:00Z",
    distanceMeters: 3000,
    durationSeconds: 1500,
  });
  expect(await getLocalActivities("autre-compte")).toEqual([]);
  await syncWorkoutOutbox(owner, () => true);
  const pending = await getLocalActivities(owner);
  expect(pending).toMatchObject([{ id, pendingSync: true }]);
  await syncWorkoutOutbox(owner, () => false);
  expect(save).toHaveBeenCalledTimes(1);
  await syncWorkoutOutbox(owner, () => true);
  const synced = await getLocalActivities(owner);
  expect(synced).toMatchObject([{ id, pendingSync: false }]);
  expect(save.mock.calls.map(([payload]) => payload.clientActivityId)).toEqual([
    id,
    id,
  ]);
  expect(mergeActivities(pending, synced)).toEqual(synced);
});

it("réessaie une confirmation de quête avec la date originale et retire la preuve après succès", async () => {
  const finish = vi
    .spyOn(apiClient, "finishDailyQuest")
    .mockRejectedValueOnce(new TypeError("Network error"))
    .mockResolvedValueOnce(undefined);
  const fixes = [
    { coords: [2, 49] as [number, number], accuracy: 5, timestamp: 1000 },
  ];
  await enqueueQuest("quest-runner", "quête-1", "2026-11-26", fixes);
  await syncWorkoutOutbox("quest-runner", () => true);
  await syncWorkoutOutbox("quest-runner", () => true);
  await syncWorkoutOutbox("quest-runner", () => true);
  expect(finish.mock.calls).toEqual([
    ["quête-1", fixes, "2026-11-26"],
    ["quête-1", fixes, "2026-11-26"],
  ]);
});
