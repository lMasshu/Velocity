import { useEffect } from "react";
import { apiClient } from "../services/apiClient";
import { DEFAULT_MAP_MARKER, findMapMarker } from "../services/mapMarkers";
import { findRegionalPalette } from "../services/regionalPalettes";
import {
  DEFAULT_PALETTE,
  lireMarqueurCarte,
  lirePalette,
  saveMapMarker,
  savePalette,
} from "./useThemeMode";

/**
 * Récompenses choisies sur l'appareil (#168) : la palette régionale et le marqueur de carte
 * ne sont pas enregistrés sur le compte. À chaque connexion d'un compte, l'application
 * vérifie auprès de l'API qu'il les a débloqués, sinon elle revient à Lime Frost ou au
 * marqueur par défaut (autre compte sur le même téléphone, défi supprimé). Hors ligne ou en
 * cas d'erreur, les choix sont gardés.
 */
export function useDeviceRewardsCheck(playerId: string | undefined) {
  useEffect(() => {
    const palette = findRegionalPalette(lirePalette());
    const marker = findMapMarker(lireMarqueurCarte());
    // Le marqueur par défaut n'a pas de récompense : rien à vérifier.
    const markerReward = marker?.rewardId
      ? { id: marker.id, rewardId: marker.rewardId }
      : null;
    if (!playerId || (!palette && !markerReward)) return;

    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then(({ rewards }) => {
        // Réponse d'un compte déjà déconnecté : elle ne vaut pas pour le compte suivant.
        if (controller.signal.aborted) return;
        const owns = (rewardId: string) =>
          rewards.some((reward) => reward.id === rewardId && reward.unlocked);

        // Le joueur a pu choisir autre chose pendant la lecture : seul l'ancien choix est retiré.
        if (
          palette &&
          !owns(palette.rewardId) &&
          lirePalette() === palette.id
        ) {
          savePalette(DEFAULT_PALETTE);
        }
        if (
          markerReward &&
          !owns(markerReward.rewardId) &&
          lireMarqueurCarte() === markerReward.id
        ) {
          saveMapMarker(DEFAULT_MAP_MARKER);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [playerId]);
}
