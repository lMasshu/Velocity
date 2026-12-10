import type { SaveActivityDto } from "./activities";
import { RewardsApi } from "./rewards";

export const DAILY_QUEST_COMPLETED_EVENT = "stride:daily-quest-completed";

export type DailyQuestOffer = {
  type: DailyQuestGoal["type"];
  difficulty?: "easy" | "medium" | "hard";
  label?: string;
  targetMeters: number;
  rewardXp: number;
};

export type DailyQuestGoal =
  | { type: "distance"; meters: number }
  | { type: "swim"; meters: number }
  | { type: "loop" | "poi"; checkpoints: [number, number][] };

export interface DailyQuestAttempt {
  id: string;
  goal?: DailyQuestGoal;
  difficulty?: DailyQuestOffer["difficulty"];
  difficultyLabel?: string;
  rewardXp?: number;
  xpEarned?: number;
  sport?: SaveActivityDto["activityType"];
  day: string;
  startedAt: number;
  expiresAt: number;
  status: "active" | "completed" | "abandoned";
}

export interface DailyQuestFix {
  coords: [number, number];
  accuracy: number;
  timestamp: number;
}

export class QuestsApi extends RewardsApi {
  async getDailyQuestOffers(
    sport: SaveActivityDto["activityType"],
  ): Promise<DailyQuestOffer[]> {
    const res = await this.authorizedFetch(
      `/api/quests/offers?sport=${sport}`,
      { method: "GET" },
    );
    const { offers } = (await res.json()) as { offers: DailyQuestOffer[] };
    return offers;
  }

  async getDailyQuest(): Promise<DailyQuestAttempt | null> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "GET",
    });
    const { quest } = (await res.json()) as { quest: DailyQuestAttempt | null };
    return quest;
  }

  async startDailyQuest(
    goal: DailyQuestGoal,
    seconds: number,
    sport?: SaveActivityDto["activityType"],
    origin?: [number, number],
  ): Promise<DailyQuestAttempt> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal, seconds, sport, origin }),
    });
    const { quest } = (await res.json()) as { quest: DailyQuestAttempt };
    return quest;
  }

  async finishDailyQuest(
    id: string,
    fixes?: DailyQuestFix[],
    day?: string,
  ): Promise<void> {
    const res = await this.authorizedFetch("/api/quests/today", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        fixes
          ? { id, status: "completed", fixes, day }
          : { id, status: "abandoned" },
      ),
    });
    if (fixes) {
      const { quest } = (await res.json()) as { quest: { xpEarned?: number } };
      window.dispatchEvent(
        new CustomEvent(DAILY_QUEST_COMPLETED_EVENT, {
          detail: { id, day, xpEarned: quest.xpEarned },
        }),
      );
    }
  }
}
