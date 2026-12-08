import { useEffect, useRef, useState } from "react";
import type { LiveRaid } from "../data/liveRaid";
import { apiClient } from "../services/apiClient";
import { RAID_RECEIPT } from "../services/workoutOutbox";

export function useRaidFeed(
  playerId?: string,
  includeCompletedCycles = false,
  enabled = true,
) {
  type Feed = {
    playerId: string;
    active: LiveRaid[];
    requestedAt?: number;
  };
  const [feed, setFeed] = useState<Feed>();
  const [failedPlayerId, setFailedPlayerId] = useState<string>();
  const refreshRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!playerId || !enabled) return;
    const controller = new AbortController();
    const key = `stride:raid-feed:${playerId}:${includeCompletedCycles ? "history:all" : "map"}`;
    const zones = new Map<string, NonNullable<LiveRaid["zone"]>>();
    const latest = new Map<string, LiveRaid>();
    let fetchZones = !includeCompletedCycles;
    try {
      const cached = localStorage.getItem(key);
      if (cached) {
        const parsed = JSON.parse(cached) as Feed;
        setFeed({ ...parsed, requestedAt: undefined });
        for (const raid of parsed.active)
          if (raid.zone) zones.set(raid.id, raid.zone);
        // Les polygones de raid pèsent plusieurs centaines de Ko : on ne les
        // redemande pas à chaque montage si le cache les contient déjà.
        if (
          !includeCompletedCycles &&
          parsed.active.length > 0 &&
          parsed.active.every((raid) => raid.zone)
        )
          fetchZones = false;
      }
    } catch {
      // The live feed still works without browser storage.
    }
    let request = 0;
    let applied = 0;
    const refresh = () => {
      const requestedAt = Date.now();
      const version = ++request;
      void apiClient
        .listRaids("active", fetchZones)
        .then((active) => {
          if (controller.signal.aborted || version < applied) return;
          for (const raid of active)
            if (raid.zone) zones.set(raid.id, raid.zone);
          fetchZones =
            !includeCompletedCycles &&
            active.some((raid) => !zones.has(raid.id));
          const keepNewest = (raid: LiveRaid): LiveRaid => {
            const previous = latest.get(raid.id);
            if ((previous?.version ?? 0) > (raid.version ?? 0))
              return previous!;
            latest.set(raid.id, raid);
            return raid;
          };
          const next = {
            playerId,
            requestedAt,
            active: active
              .map(keepNewest)
              .filter(
                (raid) =>
                  raid.status === "active" ||
                  (includeCompletedCycles &&
                    raid.scope &&
                    raid.status === "completed"),
              )
              .map((raid) => ({
                ...raid,
                zone: zones.get(raid.id) ?? null,
              })),
          };
          applied = version;
          setFeed(next);
          setFailedPlayerId(undefined);
          try {
            localStorage.setItem(key, JSON.stringify(next));
          } catch {
            /* storage quota */
          }
        })
        .catch(() => {
          if (controller.signal.aborted || version < applied) return;
          applied = version;
          setFailedPlayerId(playerId);
        });
    };
    refreshRef.current = refresh;
    refresh();
    const interval = window.setInterval(refresh, 5000);
    void apiClient
      .watchRaids(controller.signal, refresh)
      .catch(() => undefined);
    window.addEventListener("online", refresh);
    window.addEventListener(RAID_RECEIPT, refresh);
    return () => {
      controller.abort();
      refreshRef.current = null;
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener(RAID_RECEIPT, refresh);
    };
  }, [playerId, includeCompletedCycles, enabled]);
  return {
    feed: feed?.playerId === playerId ? feed : undefined,
    failed: Boolean(playerId) && failedPlayerId === playerId,
    retry: () => refreshRef.current?.(),
  };
}
