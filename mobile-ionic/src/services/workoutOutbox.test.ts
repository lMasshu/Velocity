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

it("relit le tracé en attente uniquement pour le compte propriétaire", async () => {
  const id = "trace-privee";
  await enqueueActivity("proprietaire", id, {
    activityType: "run",
    startedAt: "2026-11-17T08:00:00Z",
    endedAt: "2026-11-17T08:30:00Z",
    durationSeconds: 1800,
    distanceMeters: 5000,
    coordinates: [
      [2, 49],
      [2.05, 49],
    ],
  });
  expect(await outbox.getLocalActivity("proprietaire", id)).toMatchObject({
    pendingSync: true,
    coordinates: [
      [2, 49],
      [2.05, 49],
    ],
  });
  expect(await outbox.getLocalActivity("autre-compte", id)).toBeUndefined();
  expect((await getLocalActivities("proprietaire"))[0].coordinates).toEqual([]);
});

it("retrouve le reçu d’un lot accepté sans renvoyer ses relevés", async () => {
  const enqueue = vi.spyOn(apiClient, "enqueueRaidBatch").mockResolvedValue({
    batchId: "worker-job",
    status: "pending",
  });
  const get = vi.spyOn(apiClient, "getRaidBatch").mockResolvedValue({
    batchId: "worker-job",
    status: "confirmed",
    receipt: {
      recordingId: "worker-recording",
      targetRaidId: null,
      contributions: [],
    },
  });
  await outbox.appendRaidSamples("worker-owner", "worker-recording", "run", [
    {
      recordedAt: "2026-11-30T12:00:00Z",
      longitude: 2,
      latitude: 49,
      accuracyM: 5,
      period: 0,
    },
  ]);
  await outbox.syncRaidOutbox("worker-owner", () => true);
  expect(get).not.toHaveBeenCalled();
  await outbox.syncRaidOutbox("worker-owner", () => true);
  await outbox.syncRaidOutbox("worker-owner", () => true);
  expect(get).toHaveBeenCalledExactlyOnceWith("worker-job");
  expect(enqueue).toHaveBeenCalledTimes(1);
});

it("rejoue le même lot GPS après une réponse perdue sans mélanger les comptes", async () => {
  vi.spyOn(apiClient, "enqueueRaidBatch").mockRejectedValue(
    new ApiError("File désactivée", 404),
  );
  const confirm = vi
    .spyOn(apiClient, "confirmRaidBatch")
    .mockRejectedValueOnce(new Error("réponse perdue"))
    .mockResolvedValue({
      recordingId: "raid-recording",
      targetRaidId: null,
      contributions: [],
    });
  const sample = {
    recordedAt: "2026-11-30T12:00:00Z",
    latitude: 49,
    longitude: 2,
    accuracyM: 5,
    period: 0,
  };
  await outbox.appendRaidSamples("raid-owner", "raid-recording", "run", [
    sample,
  ]);
  await outbox.syncRaidOutbox("other-owner", () => true);
  expect(confirm).not.toHaveBeenCalled();
  await outbox.syncRaidOutbox("raid-owner", () => true);
  await outbox.appendRaidSamples("raid-owner", "raid-recording", "run", [
    { ...sample, period: 1 },
  ]);
  await outbox.syncRaidOutbox("raid-owner", () => true);
  expect(confirm.mock.calls.map(([batch]) => batch.sequence)).toEqual([
    0, 0, 1,
  ]);
  expect(confirm.mock.calls[1]).toEqual(confirm.mock.calls[0]);
  expect(confirm.mock.calls[2][0].samples[0].period).toBe(1);
});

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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([false, true])(
  "récupère une réussite sauvegardée au redémarrage (encore active : %s)",
  async (stillActive) => {
    const owner = `recovered-proof-${stillActive}`;
    const startedAt = Date.parse("2026-11-26T12:00:00Z");
    const expiresAt = startedAt + 300_000;
    const coords: [number, number] = [2, 49];
    const quest: GeneratedQuest = {
      id: "interrupted",
      type: "poi",
      title: "Parc",
      description: "",
      difficulty: "easy",
      xpReward: 0,
      origin: coords,
      destination: coords,
      waypoints: [coords, coords],
      route: {
        coordinates: [coords, coords],
        distanceKm: 0,
        durationMinutes: 5,
        elevationGain: 0,
        elevationLoss: 0,
        source: "mapbox",
      },
      createdAt: startedAt,
      attempt: {
        day: stillActive ? "2026-11-26" : undefined,
        startedAt,
        expiresAt,
      },
    };
    const fixes = [{ coords, accuracy: 5, timestamp: expiresAt - 1000 }];
    const finish = vi
      .spyOn(apiClient, "finishDailyQuest")
      .mockResolvedValue(undefined);
    vi.spyOn(Date, "now").mockReturnValue(
      expiresAt + (stillActive ? -500 : 10_000),
    );
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await outbox.saveQuestProgress(owner, quest, fixes);
    const lateQuest = {
      ...quest,
      id: "too-late",
    };
    await outbox.saveQuestProgress(owner, lateQuest, [
      { ...fixes[0], timestamp: expiresAt },
    ]);

    await Promise.all([
      outbox.recoverQuestProofs(owner, stillActive),
      outbox.recoverQuestProofs(owner, stillActive),
    ]);
    await syncWorkoutOutbox(owner, () => true);
    expect(await outbox.hasPendingDailyQuest(owner, "2026-11-26")).toBe(true);
    expect(finish).not.toHaveBeenCalled();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await syncWorkoutOutbox(owner, () => true);
    await syncWorkoutOutbox(owner, () => true);

    expect(finish.mock.calls).toEqual([[quest.id, fixes, "2026-11-26"]]);
    expect(await outbox.getQuestProgress(owner, quest.id)).toBeNull();
    if (!stillActive)
      expect(await outbox.getQuestProgress(owner, lateQuest.id)).toBeNull();
  },
);

it("conserve une course refusée avec son motif sans la renvoyer", async () => {
  const id = "197d71cb-e8e6-4b21-bf43-51369987a18c";
  const owner = "rejected-activity-runner";
  const fetch = vi.fn(async () =>
    Response.json(
      { code: "ACTIVITY_REJECTED", error: "Le tracé GPS est incomplet." },
      { status: 400 },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  await enqueueActivity(owner, id, {
    activityType: "run",
    startedAt: "2026-11-26T12:00:00Z",
    endedAt: "2026-11-26T12:25:00Z",
    distanceMeters: 3000,
    durationSeconds: 1500,
  });

  await syncWorkoutOutbox(owner, () => true);
  await syncWorkoutOutbox(owner, () => true);

  expect(await getLocalActivities(owner)).toMatchObject([
    {
      id,
      distanceMeters: 3000,
      pendingSync: false,
      syncRejection: "Le tracé GPS est incomplet.",
    },
  ]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([new TypeError("Network error"), new ApiError("Panne API", 500)])(
  "conserve la course locale après %s et la fusionne par UUID après réessai",
  async (temporaryError) => {
    const id = "abfbd63a-f699-4530-b27a-5eed74d998bb";
    const owner = "runner";
    const save = vi
      .spyOn(apiClient, "saveActivity")
      .mockRejectedValueOnce(temporaryError)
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
    expect(
      save.mock.calls.map(([payload]) => payload.clientActivityId),
    ).toEqual([id, id]);
    expect(mergeActivities(pending, synced)).toEqual(synced);
  },
);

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
