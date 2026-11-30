import { useEffect, useState } from "react";
import type { LiveRaid } from "../data/liveRaid";
import { apiClient } from "../services/apiClient";
import { RAID_RECEIPT } from "../services/workoutOutbox";

export function useRaidFeed(playerId?: string, includeRecent = false) {
  type Feed = { playerId: string; active: LiveRaid[]; recent: LiveRaid[] };
  const [feed, setFeed] = useState<Feed>();
  useEffect(() => {
    if (!playerId) return;
    const controller = new AbortController();
    const key = `stride:raid-feed:${playerId}:${includeRecent ? "history" : "map"}`;
    const zones = new Map<string, NonNullable<LiveRaid["zone"]>>();
    const latest = new Map<string, LiveRaid>();
    let fetchZones = !includeRecent;
    try {
      const cached = localStorage.getItem(key);
      if (cached) setFeed(JSON.parse(cached) as Feed);
    } catch {
      // The live feed still works without browser storage.
    }
    let request = 0;
    const refresh = () => {
      const version = ++request;
      void Promise.all([
        apiClient.listRaids("active", fetchZones),
        includeRecent
          ? apiClient.listRaids("recent", false)
          : Promise.resolve([]),
      ])
        .then(([active, recent]) => {
          if (controller.signal.aborted || version !== request) return;
          for (const raid of active)
            if (raid.zone) zones.set(raid.id, raid.zone);
          fetchZones =
            !includeRecent && active.some((raid) => !zones.has(raid.id));
          const keepNewest = (raid: LiveRaid): LiveRaid => {
            const previous = latest.get(raid.id);
            if ((previous?.version ?? 0) > (raid.version ?? 0))
              return previous!;
            latest.set(raid.id, raid);
            return raid;
          };
          const next = {
            playerId,
            active: active
              .map(keepNewest)
              .filter((raid) => raid.status === "active")
              .map((raid) => ({
                ...raid,
                zone: zones.get(raid.id) ?? null,
              })),
            recent: recent
              .map(keepNewest)
              .filter((raid) => raid.status !== "active"),
          };
          setFeed(next);
          try {
            localStorage.setItem(key, JSON.stringify(next));
          } catch {
            /* storage quota */
          }
        })
        .catch(() => undefined);
    };
    refresh();
    const interval = window.setInterval(refresh, 5000);
    void apiClient
      .watchRaids(controller.signal, refresh)
      .catch(() => undefined);
    window.addEventListener("online", refresh);
    window.addEventListener(RAID_RECEIPT, refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener(RAID_RECEIPT, refresh);
    };
  }, [playerId, includeRecent]);
  return feed?.playerId === playerId ? feed : undefined;
}
