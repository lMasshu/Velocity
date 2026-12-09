import { useEffect } from "react";
import { apiClient } from "../services/apiClient";
import { findRegionalPalette } from "../services/regionalPalettes";
import { DEFAULT_PALETTE, lirePalette, savePalette } from "./useThemeMode";

/**
 * Récompenses choisies sur l'appareil (#168) : la palette régionale n'est pas enregistrée sur
 * le compte. À chaque connexion d'un compte, l'application vérifie auprès de l'API qu'il l'a
 * débloquée, sinon elle revient à Lime Frost (autre compte sur le même téléphone, défi
 * supprimé). Hors ligne ou en cas d'erreur, le choix est gardé.
 */
export function useDeviceRewardsCheck(playerId: string | undefined) {
  useEffect(() => {
    const regional = findRegionalPalette(lirePalette());
    if (!playerId || !regional) return;

    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then(({ rewards }) => {
        // Réponse d'un compte déjà déconnecté : elle ne vaut pas pour le compte suivant.
        if (controller.signal.aborted) return;
        const owned = rewards.some(
          ({ id, unlocked }) => id === regional.rewardId && unlocked,
        );
        // Le joueur a pu choisir une autre palette pendant la lecture.
        if (!owned && lirePalette() === regional.id) {
          savePalette(DEFAULT_PALETTE);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [playerId]);
}
