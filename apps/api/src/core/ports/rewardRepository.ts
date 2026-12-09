import type { EquippedRewards, RewardFacts } from '../services/rewards.js';

export interface RewardState {
  facts: RewardFacts;
  equipped: EquippedRewards;
}

export interface RewardRepository {
  /** Faits de déblocage et choix équipés du joueur ; `null` si le joueur n'existe pas. */
  readState(playerId: string): Promise<RewardState | null>;
  /**
   * Enregistre en une fois les récompenses équipées des emplacements donnés (`null` : aucune).
   * Le déblocage est vérifié avant.
   */
  equip(playerId: string, changes: Partial<EquippedRewards>): Promise<void>;
}
