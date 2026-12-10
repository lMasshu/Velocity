import { PlayersApi } from "./players";

export interface AchievementDto {
  id: string;
  name: string;
  description: string;
  progress: number;
  target: number;
  familyId: string | null;
  rarity: string | null;
  sport?: string | null;
  unit?:
    | "count"
    | "meters"
    | "elevation"
    | "seconds"
    | "days"
    | "weeks"
    | "sports"
    | "activities";
  obtainedAt?: string | null;
  xpReward: number;
  status: "locked" | "claimable" | "claimed";
}

export interface FeaturedAchievement {
  id: string;
  tierId?: string;
  name: string;
  rarity: string | null;
  description?: string;
}

export function isFeaturedAchievement(
  value: unknown,
): value is FeaturedAchievement {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "name" in value &&
    typeof value.name === "string" &&
    (!("description" in value) || typeof value.description === "string") &&
    "rarity" in value &&
    (value.rarity === null || typeof value.rarity === "string")
  );
}

export interface AchievementCollection {
  achievements: AchievementDto[];
  longestRunMeters: number;
}

/** Raretés des trophées, de la plus haute à la plus commune. */
export const TROPHY_RARITIES = [
  "legendary",
  "epic",
  "rare",
  "uncommon",
  "common",
] as const;
export type TrophyRarity = (typeof TROPHY_RARITIES)[number];

export class AchievementsApi extends PlayersApi {
  async getAchievements(signal?: AbortSignal): Promise<AchievementCollection> {
    const response = await this.authorizedFetch(
      "/api/players/me/achievements",
      { signal },
    );
    return response.json();
  }

  async getFeaturedAchievements(
    signal?: AbortSignal,
  ): Promise<FeaturedAchievement[]> {
    const response = await this.authorizedFetch(
      "/api/players/me/featured-achievements",
      { method: "GET", signal },
    );
    const data = (await response.json()) as {
      featuredAchievements: FeaturedAchievement[];
    };
    return data.featuredAchievements;
  }

  async updateFeaturedAchievements(
    achievementIds: string[],
  ): Promise<FeaturedAchievement[]> {
    const response = await this.authorizedFetch(
      "/api/players/me/featured-achievements",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ achievementIds }),
      },
    );
    const data = (await response.json()) as {
      featuredAchievements: FeaturedAchievement[];
    };
    return data.featuredAchievements;
  }

  async claimAchievement(id: string): Promise<void> {
    await this.authorizedFetch(
      `/api/players/me/achievements/${encodeURIComponent(id)}/claim`,
      {
        method: "POST",
      },
    );
  }
}
