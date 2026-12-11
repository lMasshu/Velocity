import { describe, expect, it } from 'vitest';
import { MemoryDailyQuestRepository, newDailyQuest, verifiesQuest, type QuestFix } from './dailyQuest.js';

describe('validation de quête GPS', () => {
  const start = Date.parse('2026-11-26T12:00:00Z');
  const fix = (lat: number, elapsed: number): QuestFix =>
    ({ coords: [2, lat], accuracy: 5, timestamp: start + elapsed });

  it('exige une étape avant le retour et refuse le relevé à l’échéance', () => {
    const quest = newDailyQuest({ type: 'loop', checkpoints: [[2, 49.002], [2, 49]] }, 300, start);
    expect(verifiesQuest(quest, [fix(49, 1)], start + 1)).toBe(false);
    expect(verifiesQuest(quest, [fix(49.002, 60_000), fix(49, 300_000)], start + 300_000)).toBe(false);
    expect(verifiesQuest(quest, [fix(49.002, 60_000), fix(49, 299_999)], start + 299_999)).toBe(true);
  });

  it('compte la distance réelle et ignore les sauts et les trous GPS', () => {
    const quest = newDailyQuest({ type: 'distance', meters: 25 }, 300, start);
    expect(verifiesQuest(quest, [fix(49, 1), fix(49.0003, 5001)], start + 5001)).toBe(true);
    expect(verifiesQuest(quest, [fix(49, 1), fix(49.01, 5001)], start + 5001)).toBe(false);
    expect(verifiesQuest(quest, [fix(49, 1), fix(49.0003, 10_001)], start + 10_001)).toBe(false);
  });

  it('renouvelle le quota à minuit UTC et remplace une tentative expirée', async () => {
    const repo = new MemoryDailyQuestRepository();
    const goal = { type: 'distance', meters: 3000 } as const;
    const late = newDailyQuest(goal, 300, Date.parse('2026-11-26T23:59:00Z'));
    const nextDay = newDailyQuest(goal, 300, late.expiresAt);
    expect(late.expiresAt).toBe(Date.parse('2026-11-27T00:00:00Z'));
    expect(nextDay.day).toBe('2026-11-27');
    expect(await repo.start('player', late)).toBe(true);
    expect(await repo.start('player', nextDay)).toBe(true);
    expect(await repo.start('player', newDailyQuest(goal, 300, nextDay.expiresAt))).toBe(true);
  });
});
