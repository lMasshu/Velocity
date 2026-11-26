import {
  apiClient,
  type ActivityDto,
  type DailyQuestFix,
  type SaveActivityDto,
} from "./apiClient";

export const WORKOUT_OUTBOX_CHANGED = "stride:workout-outbox-changed";

type Entry = { key: string; playerId: string } & (
  | { type: "activity"; activity: ActivityDto; payload?: SaveActivityDto }
  | { type: "quest"; questId: string; day: string; fixes: DailyQuestFix[] }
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

async function update(action: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    action(tx.objectStore("entries"));
  });
  window.dispatchEvent(new Event(WORKOUT_OUTBOX_CHANGED));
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
    store.put({
      key: `quest:${playerId}:${questId}`,
      playerId,
      type: "quest",
      questId,
      day,
      fixes,
    } satisfies Entry),
  );
}

export async function getLocalActivities(
  playerId: string,
): Promise<ActivityDto[]> {
  return (await list(playerId)).flatMap((entry) =>
    entry.type === "activity" ? [entry.activity] : [],
  );
}

export async function hasPendingDailyQuest(
  playerId: string,
  day: string,
): Promise<boolean> {
  return (await list(playerId)).some(
    (entry) => entry.type === "quest" && entry.day === day,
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

export function syncWorkoutOutbox(
  playerId: string,
  isCurrent: () => boolean,
): Promise<void> {
  const current = inFlight.get(playerId);
  if (current) return current;
  const sync = (async () => {
    for (const entry of await list(playerId)) {
      if (!isCurrent()) return;
      try {
        if (entry.type === "quest") {
          await apiClient.finishDailyQuest(
            entry.questId,
            entry.fixes,
            entry.day,
          );
          await update((store) => store.delete(entry.key));
        } else if (entry.payload) {
          await apiClient.saveActivity(entry.payload);
          await update((store) =>
            store.put({
              ...entry,
              payload: undefined,
              activity: { ...entry.activity, pendingSync: false },
            }),
          );
        }
      } catch {
        // Un échec ne retire pas la preuve ni ne bloque les entrées suivantes.
      }
    }
  })().finally(() => inFlight.delete(playerId));
  inFlight.set(playerId, sync);
  return sync;
}
