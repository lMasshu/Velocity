import { AchievementsApi, type TrophyRarity } from "./achievements";
import { isNonNegativeNumber, toTrophyRarity } from "./validation";

/** Emplacements de récompense que cette version de l'application sait afficher. */
export const REWARD_SLOTS = ["frame", "banner", "palette", "marker"] as const;
export type RewardSlot = (typeof REWARD_SLOTS)[number];
/** Emplacements enregistrés sur le compte ; la palette reste propre à l'appareil. */
export type EquippableSlot = keyof EquippedRewardsDto;

function isRewardSlot(value: unknown): value is RewardSlot {
  return REWARD_SLOTS.some((slot) => slot === value);
}

/** Récompense cosmétique (#168) avec l'état du joueur. */
export interface RewardDto {
  id: string;
  slot: RewardSlot;
  name: string;
  description: string;
  rarity: TrophyRarity;
  unlocked: boolean;
  progress: number;
  target: number;
  /** Image téléversée de l'événement, pour une bannière d'événement. */
  imageUrl?: string | null;
}

/** Récompenses équipées enregistrées sur le compte. */
export interface EquippedRewardsDto {
  frame: string | null;
  banner: string | null;
}

export interface RewardCollectionDto {
  rewards: RewardDto[];
  equipped: EquippedRewardsDto;
}

function optionalId(value: object, key: EquippableSlot): string | null {
  const id: unknown = key in value ? Reflect.get(value, key) : null;
  return typeof id === "string" ? id : null;
}

/** Choix équipés ; un emplacement absent (API antérieure) vaut « aucun ». */
function toEquippedRewards(value: unknown): EquippedRewardsDto | null {
  if (typeof value !== "object" || value === null) return null;
  return {
    frame: optionalId(value, "frame"),
    banner: optionalId(value, "banner"),
  };
}

/** Récompense complète ; un emplacement inconnu (API plus récente) est écarté. */
function toReward(value: unknown): RewardDto | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value && typeof value.id === "string") ||
    !("slot" in value && isRewardSlot(value.slot)) ||
    !("name" in value && typeof value.name === "string") ||
    !("description" in value && typeof value.description === "string") ||
    !("unlocked" in value && typeof value.unlocked === "boolean") ||
    !("progress" in value && isNonNegativeNumber(value.progress)) ||
    !("target" in value && isNonNegativeNumber(value.target))
  ) {
    return null;
  }
  return {
    id: value.id,
    slot: value.slot,
    name: value.name,
    description: value.description,
    rarity: toTrophyRarity("rarity" in value ? value.rarity : undefined),
    unlocked: value.unlocked,
    progress: value.progress,
    target: value.target,
    ...("imageUrl" in value &&
    (typeof value.imageUrl === "string" || value.imageUrl === null)
      ? { imageUrl: value.imageUrl }
      : {}),
  };
}

export class RewardsApi extends AchievementsApi {
  /** Catalogue des récompenses avec l'état du joueur et ses choix équipés. */
  async getRewards(signal?: AbortSignal): Promise<RewardCollectionDto> {
    const response = await this.authorizedFetch("/api/rewards", { signal });
    const data: unknown = await response.json();
    const equipped =
      typeof data === "object" && data !== null && "equipped" in data
        ? toEquippedRewards(data.equipped)
        : null;
    if (
      typeof data !== "object" ||
      data === null ||
      !("rewards" in data) ||
      !Array.isArray(data.rewards) ||
      !equipped
    ) {
      throw new Error("Réponse des récompenses invalide.");
    }
    return {
      rewards: data.rewards
        .map(toReward)
        .filter((reward): reward is RewardDto => reward !== null),
      equipped,
    };
  }

  /**
   * Équipe des récompenses débloquées, ou aucune (`null`) pour un emplacement. Le serveur
   * refuse une récompense verrouillée (409) sans rien enregistrer.
   */
  async equipRewards(
    changes: Partial<EquippedRewardsDto>,
  ): Promise<EquippedRewardsDto> {
    const response = await this.authorizedFetch("/api/rewards/equipped", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(changes),
    });
    const data: unknown = await response.json();
    const equipped =
      typeof data === "object" && data !== null && "equipped" in data
        ? toEquippedRewards(data.equipped)
        : null;
    if (!equipped) throw new Error("Réponse des récompenses invalide.");
    return equipped;
  }
}
