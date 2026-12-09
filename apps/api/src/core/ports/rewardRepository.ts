import type { EquippedRewards, RewardFacts, RewardSlot } from '../services/rewards.js';

export interface RewardState {
  facts: RewardFacts;
  equipped: EquippedRewards;
}

export interface RewardRepository {
  /** Faits de déblocage et choix équipés du joueur ; `null` si le joueur n'existe pas. */
  readState(playerId: string): Promise<RewardState | null>;
  /** Enregistre la récompense équipée d'un emplacement (`null` : aucune). Le déblocage est vérifié avant. */
  equip(playerId: string, slot: RewardSlot, rewardId: string | null): Promise<void>;
}
