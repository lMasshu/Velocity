import { QuestsApi } from "./quests";

/** Longueur maximale de l'objectif libre (même limite que l'API). */
export const COACH_GOAL_MAX_LENGTH = 200;

export interface CoachSettingsDto {
  coachEnabled: boolean;
  /** Objectif libre (« Courir un marathon »), `null` sans objectif. */
  coachGoalText: string | null;
  /** Date de course facultative, AAAA-MM-JJ. */
  coachRaceDate: string | null;
}

export interface CoachWeeklySummaryDto {
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  activityCount: number;
  elevationGainMeters: number;
}

export interface CoachWeeklyReportDto {
  id: string;
  playerId: string;
  year: number;
  weekNumber: number;
  summary: CoachWeeklySummaryDto;
  /** Objectif du joueur au moment du bilan. */
  goal: { text: string | null; raceDate: string | null };
  /** Conseils calculés par le serveur, affichés tels quels. */
  advice: { actions: string[]; warnings: string[] };
  reportText: string;
  createdAt: string;
}

export class CoachApi extends QuestsApi {
  /**
   * Récupère les paramètres du Maître de Guilde (activation et objectif).
   */
  async getCoachSettings(): Promise<CoachSettingsDto> {
    const res = await this.authorizedFetch("/api/coach/settings", {
      method: "GET",
    });
    return res.json();
  }

  /**
   * Met à jour les paramètres du Maître de Guilde.
   */
  async updateCoachSettings(
    settings: Partial<CoachSettingsDto>,
  ): Promise<CoachSettingsDto> {
    const res = await this.authorizedFetch("/api/coach/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    return res.json();
  }

  /**
   * Récupère le bilan hebdomadaire actuel généré par le Maître de Guilde.
   */
  async getCoachWeeklyReport(): Promise<{
    report: CoachWeeklyReportDto | null;
    enabled: boolean;
  }> {
    const res = await this.authorizedFetch("/api/coach/weekly-report", {
      method: "GET",
    });
    return res.json();
  }
}
