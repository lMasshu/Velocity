import { randomUUID } from 'node:crypto';
import type { CoachWeeklyReport, NewCoachWeeklyReport } from '../../../core/entities/coach.js';
import type { ICoachRepository } from '../../../core/ports/coachRepository.js';

export class InMemoryCoachRepository implements ICoachRepository {
  private readonly reports = new Map<string, CoachWeeklyReport>();

  private reportKey(playerId: string, year: number, weekNumber: number): string {
    return `${playerId}:${year}:${weekNumber}`;
  }

  async getWeeklyReport(
    playerId: string,
    year: number,
    weekNumber: number,
  ): Promise<CoachWeeklyReport | null> {
    const report = this.reports.get(this.reportKey(playerId, year, weekNumber));
    return report ? copyReport(report) : null;
  }

  async saveWeeklyReport(report: NewCoachWeeklyReport): Promise<CoachWeeklyReport> {
    const key = this.reportKey(report.playerId, report.year, report.weekNumber);
    const existing = this.reports.get(key);
    const saved = copyReport({
      ...report,
      id: existing ? existing.id : randomUUID(),
      createdAt: new Date(),
    });
    this.reports.set(key, saved);
    return copyReport(saved);
  }
}

function copyReport(report: CoachWeeklyReport): CoachWeeklyReport {
  return {
    ...report,
    summary: { ...report.summary },
    goal: { ...report.goal },
    advice: { actions: [...report.advice.actions], warnings: [...report.advice.warnings] },
  };
}
