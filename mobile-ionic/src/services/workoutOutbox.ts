import {
  apiClient,
  ActivityAlreadyImportedError,
  ApiError,
  type ActivityDto,
  type DailyQuestFix,
  type SaveActivityDto,
} from "./apiClient";
import type { GeneratedQuest } from "./questGenerator";
import type {
  RaidBatch,
  RaidReceipt,
  RaidSample,
  RaidSport,
} from "../data/liveRaid";

export const WORKOUT_OUTBOX_CHANGED = "stride:workout-outbox-changed";
export const QUEST_PROOF_REJECTED = "stride:quest-proof-rejected";
export const RAID_RECEIPT = "stride:raid-receipt";
export const RAID_PENDING = "stride:raid-pending";

type Entry = { key: string; playerId: string } & (
  | { type: "activity"; activity: ActivityDto; payload?: SaveActivityDto }
  | {
      type: "quest";
      questId: string;
      day: string;
      fixes: DailyQuestFix[];
      rejected?: boolean;
    }
  | { type: "quest-progress"; quest: GeneratedQuest; fixes: DailyQuestFix[] }
  | { type: "raid-draft"; batch: RaidBatch; rejected?: boolean }
  | {
      type: "raid-batch";
      batch: RaidBatch;
      rejected?: boolean;
      batchId?: string;
    }
);

let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("stride-workout-outbox", 1);
    request.onupgradeneeded = () => {
      request.result
        .createObjectStore("entries", { keyPath: "key" })
        .createIndex("playerId", "playerId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function update(
  action: (store: IDBObjectStore) => void,
  notify = true,
): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    action(tx.objectStore("entries"));
  });
  if (notify) window.dispatchEvent(new Event(WORKOUT_OUTBOX_CHANGED));
}

export function saveQuestProgress(
  playerId: string,
  quest: GeneratedQuest,
  fixes: DailyQuestFix[],
): Promise<void> {
  const entry = {
    key: `progress:${playerId}:${quest.id}`,
    playerId,
    type: "quest-progress",
    quest,
    fixes: [...fixes],
  } satisfies Entry;
  return update((store) => store.put(entry), false);
}

export async function getQuestProgress(
  playerId: string,
  id: string | undefined,
) {
  const runs = (await list(playerId)).filter(
    (entry) => entry.type === "quest-progress",
  );
  return (
    runs.find((entry) =>
      id
        ? entry.quest.id === id
        : (entry.quest.attempt?.expiresAt ?? 0) > Date.now(),
    ) ?? null
  );
}

export function clearQuestProgress(
  playerId: string,
  id: string,
): Promise<void> {
  return update((store) => store.delete(`progress:${playerId}:${id}`), false);
}
async function list(playerId: string): Promise<Entry[]> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction("entries")
      .objectStore("entries")
      .index("playerId")
      .getAll(playerId);
    request.onsuccess = () => resolve(request.result as Entry[]);
    request.onerror = () => reject(request.error);
  });
}

export function appendRaidSamples(
  playerId: string,
  recordingId: string,
  sport: RaidSport,
  samples: RaidSample[],
): Promise<void> {
  const key = `raid-draft:${playerId}:${recordingId}`;
  return update((store) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const previous = request.result as
        Extract<Entry, { batch: RaidBatch }> | undefined;
      const batch = previous?.batch ?? {
        recordingId,
        sport,
        sequence: 0,
        samples: [],
      };
      if (previous?.rejected) return;
      batch.samples.push(...samples);
      while (batch.samples.length >= 30) {
        store.put({
          key: `raid-batch:${playerId}:${recordingId}:${batch.sequence}`,
          playerId,
          type: "raid-batch",
          batch: { ...batch, samples: batch.samples.splice(0, 30) },
        } satisfies Entry);
        batch.sequence++;
      }
      store.put({ key, playerId, type: "raid-draft", batch } satisfies Entry);
    };
  }, false);
}

const raidSync = new Map<string, Promise<void>>();

export function syncRaidOutbox(
  playerId: string,
  isCurrent: () => boolean,
): Promise<void> {
  if (navigator.onLine === false) return Promise.resolve();
  const existing = raidSync.get(playerId);
  if (existing) return existing;
  const sync = (async () => {
    await update((store) => {
      const request = store.index("playerId").getAll(playerId);
      request.onsuccess = () => {
        for (const entry of request.result as Entry[]) {
          if (
            entry.type !== "raid-draft" ||
            !entry.batch.samples.length ||
            entry.rejected
          )
            continue;
          const { batch } = entry;
          store.put({
            ...entry,
            type: "raid-batch",
            key: `raid-batch:${playerId}:${batch.recordingId}:${batch.sequence}`,
          } satisfies Entry);
          store.put({
            ...entry,
            batch: { ...batch, sequence: batch.sequence + 1, samples: [] },
          });
        }
      };
    }, false);
    const batches = (await list(playerId))
      .filter((entry) => entry.type === "raid-batch")
      .sort((a, b) => a.batch.sequence - b.batch.sequence);
    const blocked = new Set<string>();
    for (const entry of batches) {
      if (!isCurrent()) return;
      if (entry.rejected || blocked.has(entry.batch.recordingId)) {
        blocked.add(entry.batch.recordingId);
        continue;
      }
      try {
        const lookup = entry.batchId
          ? await apiClient
              .getRaidBatch(entry.batchId)
              .catch((error: unknown) => {
                if (error instanceof ApiError && error.status === 404)
                  return null;
                throw error;
              })
          : null;
        if (!isCurrent()) return;
        const job =
          lookup ??
          (await apiClient
            .enqueueRaidBatch(entry.batch)
            .catch((error: unknown) => {
              if (error instanceof ApiError && error.status === 404)
                return null;
              throw error;
            }));
        if (job?.status === "pending") {
          await update(
            (store) => store.put({ ...entry, batchId: job.batchId }),
            false,
          );
          if (isCurrent())
            window.dispatchEvent(
              new CustomEvent(RAID_PENDING, {
                detail: { recordingId: entry.batch.recordingId },
              }),
            );
          continue;
        }
        if (!isCurrent()) return;
        if (job?.status === "rejected") throw new ApiError(job.reason, 409);
        const receipt =
          job?.receipt ?? (await apiClient.confirmRaidBatch(entry.batch));
        await update((store) => store.delete(entry.key), false);
        if (isCurrent()) {
          window.dispatchEvent(
            new CustomEvent<RaidReceipt>(RAID_RECEIPT, { detail: receipt }),
          );
        }
      } catch (error) {
        blocked.add(entry.batch.recordingId);
        if (
          error instanceof ApiError &&
          [400, 409, 413].includes(error.status)
        ) {
          await update(
            (store) =>
              store.put({
                ...entry,
                rejected: true,
                batch: { ...entry.batch, samples: [] },
              }),
            false,
          );
        }
      }
    }
  })().finally(() => raidSync.delete(playerId));
  raidSync.set(playerId, sync);
  return sync;
}

export function enqueueActivity(
  playerId: string,
  id: string,
  payload: SaveActivityDto,
): Promise<void> {
  const activity: ActivityDto = {
    id,
    playerId,
    activityType: payload.activityType,
    startedAt: payload.startedAt,
    endedAt: payload.endedAt,
    durationSeconds: payload.durationSeconds,
    distanceMeters: payload.distanceMeters,
    elevationGainMeters: payload.elevationGainMeters ?? 0,
    coordinates: [],
    createdAt: payload.endedAt,
    pendingSync: true,
  };
  return update((store) =>
    store.put({
      key: `activity:${playerId}:${id}`,
      playerId,
      type: "activity",
      activity,
      payload: { ...payload, clientActivityId: id },
    } satisfies Entry),
  );
}

export function enqueueQuest(
  playerId: string,
  questId: string,
  day: string,
  fixes: DailyQuestFix[],
): Promise<void> {
  return update((store) =>
    queueQuestProof(store, playerId, questId, day, fixes),
  );
}

function queueQuestProof(
  store: IDBObjectStore,
  playerId: string,
  questId: string,
  day: string,
  fixes: DailyQuestFix[],
): void {
  const key = `quest:${playerId}:${questId}`;
  const existing = store.get(key);
  existing.onsuccess = () => {
    if (!existing.result) {
      store.put({
        key,
        playerId,
        type: "quest",
        questId,
        day,
        fixes,
      } satisfies Entry);
    }
    // Ne retire les relevés qu'une fois la preuve mise en file, dans la même transaction.
    store.delete(`progress:${playerId}:${questId}`);
  };
}

export async function getLocalActivities(
  playerId: string,
): Promise<ActivityDto[]> {
  return (await list(playerId)).flatMap((entry) =>
    entry.type === "activity" ? [entry.activity] : [],
  );
}

/** Le résumé reste léger pour les listes. Seule la fiche relit le tracé en attente. */
export async function getLocalActivity(
  playerId: string,
  id: string,
): Promise<ActivityDto | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction("entries")
      .objectStore("entries")
      .get(`activity:${playerId}:${id}`);
    request.onsuccess = () => {
      const entry: Entry | undefined = request.result;
      if (entry?.type !== "activity" || entry.playerId !== playerId)
        return resolve(undefined);
      const { activity, payload } = entry;
      resolve(
        payload
          ? {
              ...activity,
              coordinates: payload.coordinates ?? activity.coordinates,
              recording: payload.recording,
              external: payload.external,
            }
          : activity,
      );
    };
    request.onerror = () => reject(request.error);
  });
}

export async function hasPendingDailyQuest(
  playerId: string,
  day: string,
): Promise<boolean> {
  return (await list(playerId)).some(
    (entry) => entry.type === "quest" && entry.day === day && !entry.rejected,
  );
}

export async function hasRejectedDailyQuest(
  playerId: string,
  day: string,
): Promise<boolean> {
  return (await list(playerId)).some(
    (entry) => entry.type === "quest" && entry.day === day && entry.rejected,
  );
}

export function cacheRemoteActivities(
  playerId: string,
  activities: ActivityDto[],
): Promise<void> {
  return update((store) => {
    for (const activity of activities) {
      if (activity.playerId !== playerId) continue;
      const key = `activity:${playerId}:${activity.id}`;
      store.put({
        key,
        playerId,
        type: "activity",
        activity: {
          ...activity,
          recording: undefined,
          coordinates: [],
          pendingSync: false,
        },
      } satisfies Entry);
    }
  });
}

export function mergeActivities(
  local: ActivityDto[],
  remote: ActivityDto[],
): ActivityDto[] {
  return [
    ...new Map(
      [...local, ...remote].map((entry) => [entry.id, entry]),
    ).values(),
  ].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

const inFlight = new Map<string, Promise<void>>();

export async function recoverQuestProofs(
  playerId: string,
  includeActive = false,
): Promise<void> {
  const now = Date.now();
  const interrupted = (await list(playerId)).filter(
    (entry) =>
      entry.type === "quest-progress" &&
      entry.quest.attempt &&
      (includeActive || entry.quest.attempt.expiresAt <= now),
  );
  if (!interrupted.length) return;
  const { replayQuestFixes } = await import("./questProgress");
  let recovered = false;
  await update((store) => {
    for (const { key } of interrupted) {
      const request = store.get(key);
      request.onsuccess = () => {
        const progress = request.result as Entry | undefined;
        if (progress?.type !== "quest-progress") return;
        const { quest, fixes } = progress;
        if (!quest.attempt) return;
        if (replayQuestFixes(quest, fixes).status === "success") {
          const day =
            quest.attempt.day ??
            new Date(quest.attempt.startedAt).toISOString().slice(0, 10);
          queueQuestProof(store, playerId, quest.id, day, fixes);
          recovered = true;
        } else if (quest.attempt.expiresAt <= now) {
          store.delete(key);
        }
      };
    }
  }, false);
  if (recovered) window.dispatchEvent(new Event(WORKOUT_OUTBOX_CHANGED));
}

export function syncWorkoutOutbox(
  playerId: string,
  isCurrent: () => boolean,
): Promise<void> {
  const current = inFlight.get(playerId);
  if (current) return current;
  const sync = (async () => {
    if (navigator.onLine === false) return;
    for (const entry of await list(playerId)) {
      if (!isCurrent()) return;
      try {
        if (entry.type === "quest") {
          if (entry.rejected) continue;
          await apiClient.finishDailyQuest(
            entry.questId,
            entry.fixes,
            entry.day,
          );
          await update((store) => store.delete(entry.key));
        } else if (
          entry.type === "activity" &&
          entry.payload &&
          !entry.activity.syncRejection
        ) {
          await apiClient.saveActivity(entry.payload);
          await update((store) =>
            store.put({
              ...entry,
              payload: undefined,
              activity: { ...entry.activity, pendingSync: false },
            }),
          );
        }
      } catch (error) {
        if (
          entry.type === "activity" &&
          error instanceof ApiError &&
          ((error.status === 400 && error.code === "ACTIVITY_REJECTED") ||
            error.status === 413 ||
            error instanceof ActivityAlreadyImportedError)
        ) {
          const reason =
            error.status === 413
              ? "L’enregistrement dépasse la taille acceptée par le serveur."
              : error instanceof ActivityAlreadyImportedError
                ? "Cette séance a déjà été importée."
                : error.message;
          await update((store) =>
            store.put({
              ...entry,
              activity: {
                ...entry.activity,
                pendingSync: false,
                syncRejection: reason,
              },
            }),
          );
        }
        if (
          entry.type === "quest" &&
          error instanceof ApiError &&
          [400, 404, 409, 422].includes(error.status)
        ) {
          await update((store) =>
            store.put({ ...entry, fixes: [], rejected: true }),
          );
          window.dispatchEvent(
            new CustomEvent(QUEST_PROOF_REJECTED, {
              detail: { id: entry.questId },
            }),
          );
        }
        // Une erreur temporaire laisse l’entrée disponible pour le prochain envoi.
      }
    }
  })().finally(() => inFlight.delete(playerId));
  inFlight.set(playerId, sync);
  return sync;
}
