import type { ProfileBannerDto, RewardCollectionDto } from "./apiClient";

/** Bannière France, débloquée au premier objectif national atteint (catalogue de l'API). */
export const FRANCE_BANNER_ID = "banner-france";

/** Bannière équipée du joueur connecté, telle que la décrit son catalogue de récompenses. */
export function equippedBanner(
  collection: RewardCollectionDto,
): ProfileBannerDto | null {
  const id = collection.equipped.banner;
  const reward = collection.rewards.find(
    (item) => item.id === id && item.slot === "banner" && item.unlocked,
  );
  return reward
    ? { id: reward.id, name: reward.name, imageUrl: reward.imageUrl ?? null }
    : null;
}

/** Signalé après un changement de récompense équipée : le profil, toujours monté, se relit. */
export const REWARDS_CHANGED_EVENT = "stride:recompenses-modifiees";

export function announceRewardsChanged(): void {
  window.dispatchEvent(new Event(REWARDS_CHANGED_EVENT));
}
