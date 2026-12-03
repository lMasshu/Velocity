import type { AchievementFacts, ClaimReceipt } from '../services/achievements.js';

export interface AchievementRepository {
  readFacts(playerId: string): Promise<AchievementFacts>;
  readFeaturedIds(playerId: string): Promise<string[]>;
  saveFeaturedIds(playerId: string, ids: string[]): Promise<void>;
  listClaims(playerId: string): Promise<Map<string, ClaimReceipt>>;
  claim(playerId: string, id: string, xp: number): Promise<ClaimReceipt & { newlyClaimed: boolean }>;
}
