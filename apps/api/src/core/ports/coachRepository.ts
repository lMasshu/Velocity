import type { CoachWeeklyReport, NewCoachWeeklyReport } from '../entities/coach.js';

export interface ICoachRepository {
  /** Récupère le bilan d'une semaine précise pour un joueur, sinon `null`. */
  getWeeklyReport(
    playerId: string,
    year: number,
    weekNumber: number,
  ): Promise<CoachWeeklyReport | null>;

  /** Enregistre un bilan hebdomadaire (ou met à jour s'il existe déjà pour la même semaine). */
  saveWeeklyReport(report: NewCoachWeeklyReport): Promise<CoachWeeklyReport>;
}
