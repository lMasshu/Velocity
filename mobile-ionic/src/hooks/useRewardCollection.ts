import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../auth/authContext";
import {
  apiClient,
  type EquippedRewardsDto,
  type RewardCollectionDto,
  type RewardSlot,
} from "../services/apiClient";
import { announceRewardsChanged } from "../services/profileBanners";
import { useToasts } from "./useToasts";

export type RewardCollectionLoad =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; value: RewardCollectionDto };

const FAILURE_MESSAGES: Record<RewardSlot, string> = {
  frame: "Impossible de changer de cadre.",
  banner: "Impossible de changer de bannière.",
};

/**
 * Catalogue des récompenses du joueur connecté et choix de celles qu'il équipe (#168), pour
 * Paramètres › Apparence. Le choix s'affiche tout de suite et revient en arrière si l'API
 * le refuse.
 */
export function useRewardCollection() {
  const { refreshPlayer } = useAuth();
  const { showToast } = useToasts();
  const [load, setLoad] = useState<RewardCollectionLoad>({ state: "loading" });
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then((value) => setLoad({ state: "ready", value }))
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ state: "error" });
      });
    return () => controller.abort();
  }, []);

  const setEquipped = (equipped: EquippedRewardsDto) =>
    setLoad((current) =>
      current.state === "ready"
        ? { state: "ready", value: { ...current.value, equipped } }
        : current,
    );

  const equip = useCallback(
    async (slot: RewardSlot, id: string | null) => {
      if (load.state !== "ready" || savingRef.current) return;
      const previous = load.value.equipped;
      if (previous[slot] === id) return;
      savingRef.current = true;
      setSaving(true);
      setEquipped({ ...previous, [slot]: id });
      try {
        await apiClient.equipRewards({ [slot]: id });
        announceRewardsChanged();
        // L'avatar de la barre du haut et du profil lit le cadre du joueur connecté.
        if (slot === "frame") await refreshPlayer().catch(() => undefined);
      } catch {
        setEquipped(previous);
        showToast({ message: FAILURE_MESSAGES[slot] });
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [load, refreshPlayer, showToast],
  );

  return { load, saving, equip };
}
