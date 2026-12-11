import type { Pool } from 'pg';
import type {
  CoachAdvice,
  CoachWeeklyReport,
  CoachWeeklySummary,
  NewCoachWeeklyReport,
} from '../../../core/entities/coach.js';
import type { CoachGoal } from '../../../core/entities/player.js';
import type { ICoachRepository } from '../../../core/ports/coachRepository.js';
import { isUuid } from './pgErrors.js';

interface WeeklyReportRow {
  id: string;
  player_id: string;
  year: number;
  week_number: number;
  summary: CoachWeeklySummary;
  /** `{}` pour un bilan antérieur à la migration 022. */
  goal: Partial<CoachGoal>;
  advice: Partial<CoachAdvice>;
  report_text: string;
  created_at: Date;
}

function toWeeklyReport(row: WeeklyReportRow): CoachWeeklyReport {
  return {
    id: row.id,
    playerId: row.player_id,
    year: row.year,
    weekNumber: row.week_number,
    summary: row.summary,
    goal: { text: row.goal.text ?? null, raceDate: row.goal.raceDate ?? null },
    advice: {
      actions: Array.isArray(row.advice.actions) ? row.advice.actions : [],
      warnings: Array.isArray(row.advice.warnings) ? row.advice.warnings : [],
    },
    reportText: row.report_text,
    createdAt: row.created_at,
  };
}

export class PgCoachRepository implements ICoachRepository {
  constructor(private readonly pool: Pool) {}

  async getWeeklyReport(
    playerId: string,
    year: number,
    weekNumber: number,
  ): Promise<CoachWeeklyReport | null> {
    if (!isUuid(playerId)) return null;

    const { rows } = await this.pool.query<WeeklyReportRow>(
      `SELECT id, player_id, year, week_number, summary, goal, advice, report_text, created_at
         FROM coach_weekly_reports
        WHERE player_id = $1 AND year = $2 AND week_number = $3`,
      [playerId, year, weekNumber],
    );

    return rows[0] ? toWeeklyReport(rows[0]) : null;
  }

  async saveWeeklyReport(report: NewCoachWeeklyReport): Promise<CoachWeeklyReport> {
    const { rows } = await this.pool.query<WeeklyReportRow>(
      `INSERT INTO coach_weekly_reports
         (player_id, year, week_number, summary, goal, advice, report_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (player_id, year, week_number)
       DO UPDATE SET
         summary = EXCLUDED.summary,
         goal = EXCLUDED.goal,
         advice = EXCLUDED.advice,
         report_text = EXCLUDED.report_text,
         created_at = now()
       RETURNING id, player_id, year, week_number, summary, goal, advice, report_text, created_at`,
      [
        report.playerId,
        report.year,
        report.weekNumber,
        JSON.stringify(report.summary),
        JSON.stringify(report.goal),
        JSON.stringify(report.advice),
        report.reportText,
      ],
    );

    return toWeeklyReport(rows[0]!);
  }
}
