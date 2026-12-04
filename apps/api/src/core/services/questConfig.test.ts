import { describe, expect, it } from 'vitest';
import { dailyQuestOffers } from './questConfig.js';

describe('daily quest offers', () => {
  it('rotates all three difficulties across the three quest types', () => {
    const days = ['2026-12-02', '2026-12-03', '2026-12-04'];
    // L'offre de nage n'a pas de difficulté : elle donnerait null.
    const difficulties = (day: string) =>
      dailyQuestOffers(day, 1, 'run').map(offer => ('difficulty' in offer ? offer.difficulty : null));
    expect(days.map(difficulties)).toEqual([
      ['hard', 'easy', 'medium'],
      ['easy', 'medium', 'hard'],
      ['medium', 'hard', 'easy'],
    ]);
  });

  it('uses the same difficulty and reward for different sports but scales their targets', () => {
    const day = '2026-12-02';
    expect(dailyQuestOffers(day, 1, 'run').find(offer => offer.type === 'distance'))
      .toMatchObject({ difficulty: 'medium', targetMeters: 3000, rewardXp: 200 });
    expect(dailyQuestOffers(day, 1, 'bike').find(offer => offer.type === 'distance'))
      .toMatchObject({ difficulty: 'medium', targetMeters: 12000, rewardXp: 200 });
    expect(dailyQuestOffers(day, 10, 'bike').find(offer => offer.type === 'distance'))
      .toMatchObject({ difficulty: 'medium', targetMeters: 30000, rewardXp: 200 });
  });

  it('propose des distances adaptées au VTT et au ski de fond', () => {
    const distance = (sport: Parameters<typeof dailyQuestOffers>[2], level: number) =>
      dailyQuestOffers('2026-12-02', level, sport).find(offer => offer.type === 'distance')
        ?.targetMeters;
    expect([1, 5, 10].map(level => distance('mtb', level))).toEqual([10000, 18000, 25000]);
    expect([1, 5, 10].map(level => distance('cross-country-ski', level))).toEqual([
      5000, 10000, 15000,
    ]);
  });

  it('keeps swimming at a single 500 m target and 200 XP', () => {
    expect(dailyQuestOffers('2026-12-02', 10, 'swim')).toMatchObject([
      { type: 'swim', targetMeters: 500, rewardXp: 200 },
    ]);
  });
});
