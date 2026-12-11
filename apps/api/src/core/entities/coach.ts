import type { CoachGoal } from './player.js';

/** Résumé agrégé des activités de la semaine pour l'IA et l'affichage. */
export interface CoachWeeklySummary {
  totalDistanceMeters: number;
  totalDurationSeconds: number;
  activityCount: number;
  elevationGainMeters: number;
}

/**
 * Conseils calculés par le serveur à partir des statistiques et de l'objectif. Ils sont
 * affichés tels quels : le modèle de langage ne fait que les commenter, sans changer un chiffre.
 */
export interface CoachAdvice {
  /** Choses à faire cette semaine, une phrase chacune. */
  actions: string[];
  /** Points d'attention (hausse de volume trop rapide, course trop proche…). */
  warnings: string[];
}

/** Bilan hebdomadaire mis en cache en base de données (1 par semaine par joueur). */
export interface CoachWeeklyReport {
  id: string;
  playerId: string;
  year: number;
  weekNumber: number;
  summary: CoachWeeklySummary;
  /** Objectif du joueur au moment du bilan : le bilan est refait s'il change. */
  goal: CoachGoal;
  advice: CoachAdvice;
  reportText: string;
  createdAt: Date;
}

export type NewCoachWeeklyReport = Omit<CoachWeeklyReport, 'id' | 'createdAt'>;
