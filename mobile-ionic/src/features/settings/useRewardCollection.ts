import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/authContext";
import {
  apiClient,
  type EquippedRewardsDto,
  type RewardCollectionDto,
  type EquippableSlot,
} from "../../services/apiClient";
import { announceRewardsChanged } from "../../services/profileBanners";
import { useToasts } from "../../hooks/useToasts";

export type RewardCollectionLoad =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; value: RewardCollectionDto };

type EquippedChanges = Partial<EquippedRewardsDto>;

function failureMessage(changes: EquippedChanges): string {
  if (changes.frame !== undefined && changes.banner !== undefined) {
    return "Impossible de changer de cadre et de bannière.";
  }
  return changes.frame !== undefined
    ? "Impossible de changer de cadre."
    : "Impossible de changer de bannière.";
}

function withEquipped(
  current: RewardCollectionLoad,
  changes: EquippedChanges,
): RewardCollectionLoad {
  return current.state === "ready"
    ? {
        state: "ready",
        value: {
          ...current.value,
          equipped: { ...current.value.equipped, ...changes },
        },
      }
    : current;
}

/**
 * Catalogue des récompenses du joueur connecté et choix de celles qu'il équipe (#168), pour
 * Paramètres › Apparence. Le choix s'affiche tout de suite et revient en arrière si l'API
 * le refuse. Les choix faits pendant un envoi partent ensemble juste après : le dernier
 * geste l'emporte, sans requêtes concurrentes.
 */
export function useRewardCollection() {
  const { refreshPlayer } = useAuth();
  const { showToast } = useToasts();
  const [load, setLoad] = useState<RewardCollectionLoad>({ state: "loading" });
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  /** Choix confirmés par l'API, pour revenir en arrière après un refus. */
  const confirmedRef = useRef<EquippedRewardsDto>({
    frame: null,
    banner: null,
  });
  /** Choix affichés, pas encore envoyés. */
  const pendingRef = useRef<EquippedChanges>({});

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then((value) => {
        confirmedRef.current = value.equipped;
        setLoad({ state: "ready", value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ state: "error" });
      });
    return () => controller.abort();
  }, []);

  const sendPending = useCallback(async () => {
    savingRef.current = true;
    setSaving(true);
    while (Object.keys(pendingRef.current).length > 0) {
      const changes = pendingRef.current;
      pendingRef.current = {};
      try {
        await apiClient.equipRewards(changes);
        confirmedRef.current = { ...confirmedRef.current, ...changes };
        announceRewardsChanged();
        // L'avatar de la barre du haut et du profil lit le cadre du joueur connecté.
        if (changes.frame !== undefined) {
          await refreshPlayer().catch(() => undefined);
        }
      } catch {
        // Les choix faits pendant cet envoi restent affichés : ils partent au tour suivant.
        const shown = { ...confirmedRef.current, ...pendingRef.current };
        setLoad((current) => withEquipped(current, shown));
        showToast({ message: failureMessage(changes) });
      }
    }
    savingRef.current = false;
    setSaving(false);
  }, [refreshPlayer, showToast]);

  const equip = useCallback(
    (slot: EquippableSlot, id: string | null) => {
      if (load.state !== "ready" || load.value.equipped[slot] === id) return;
      pendingRef.current = { ...pendingRef.current, [slot]: id };
      setLoad((current) => withEquipped(current, { [slot]: id }));
      if (!savingRef.current) void sendPending();
    },
    [load, sendPending],
  );

  return { load, saving, equip };
}
