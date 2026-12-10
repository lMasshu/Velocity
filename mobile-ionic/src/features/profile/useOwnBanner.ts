import { useEffect, useState } from "react";
import { apiClient, type ProfileBannerDto } from "../../services/apiClient";
import {
  equippedBanner,
  REWARDS_CHANGED_EVENT,
} from "../../services/profileBanners";

/**
 * Bannière équipée du joueur connecté (#168), relue après un changement dans Apparence :
 * l'onglet Profil reste monté. Une erreur de chargement laisse le profil sans bannière.
 */
export function useOwnBanner(
  playerId: string | undefined,
): ProfileBannerDto | null {
  const [banner, setBanner] = useState<ProfileBannerDto | null>(null);

  useEffect(() => {
    if (!playerId) {
      setBanner(null);
      return;
    }
    let controller = new AbortController();
    const read = () => {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      apiClient
        .getRewards(signal)
        .then((collection) => {
          if (!signal.aborted) setBanner(equippedBanner(collection));
        })
        .catch(() => undefined);
    };
    read();
    window.addEventListener(REWARDS_CHANGED_EVENT, read);
    return () => {
      controller.abort();
      window.removeEventListener(REWARDS_CHANGED_EVENT, read);
    };
  }, [playerId]);

  return banner;
}
