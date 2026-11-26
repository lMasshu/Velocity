import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient, ApiError, type ActivitySaveResult } from "./apiClient";
import {
  enqueueActivity,
  enqueueQuest,
  getLocalActivities,
  mergeActivities,
  syncWorkoutOutbox,
} from "./workoutOutbox";
import * as outbox from "./workoutOutbox";
import type { GeneratedQuest } from "./questGenerator";

it("retrouve les relevés d’une tentative pour le bon compte uniquement", async () => {
  const quest = {
    id: "resume",
    attempt: { startedAt: 1000, expiresAt: 301000 },
  } as GeneratedQuest;
  const fixes = [
    { coords: [2, 49] as [number, number], accuracy: 5, timestamp: 2000 },
  ];
  await outbox.saveQuestProgress("runner-resume", quest, fixes);
  expect(await outbox.getQuestProgress("another-runner", quest.id)).toBeNull();
  expect(
    await outbox.getQuestProgress("runner-resume", quest.id),
  ).toMatchObject({ quest, fixes });
  await outbox.clearQuestProgress("runner-resume", quest.id);
  expect(await outbox.getQuestProgress("runner-resume", quest.id)).toBeNull();
});

it("signale un rejet définitif et arrête les renvois de la preuve", async () => {
  const finish = vi
    .spyOn(apiClient, "finishDailyQuest")
    .mockRejectedValue(new ApiError("Preuve invalide", 422));
  await enqueueQuest("rejected-runner", "quest-rejected", "2026-11-26", [
    { coords: [2, 49], accuracy: 5, timestamp: 2000 },
  ]);
  await syncWorkoutOutbox("rejected-runner", () => true);
  expect(
    await outbox.hasPendingDailyQuest("rejected-runner", "2026-11-26"),
  ).toBe(false);
  expect(
    await outbox.hasRejectedDailyQuest("rejected-runner", "2026-11-26"),
  ).toBe(true);
  await syncWorkoutOutbox("rejected-runner", () => true);
  expect(finish).toHaveBeenCalledTimes(1);
});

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
