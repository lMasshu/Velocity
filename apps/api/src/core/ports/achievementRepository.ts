import type { AchievementFacts, ClaimReceipt } from '../services/achievements.js';

export interface AchievementRepository {
  readFacts(playerId: string): Promise<AchievementFacts>;
  listClaims(playerId: string): Promise<Map<string, ClaimReceipt>>;
  claim(playerId: string, id: string, xp: number): Promise<ClaimReceipt & { newlyClaimed: boolean }>;
}
