import { describe, expect, it } from 'vitest';
import { dailyQuestOffers } from './questConfig.js';

describe('daily quest offers', () => {
  it('rotates all three difficulties across the three quest types', () => {
    const days = ['2026-12-02', '2026-12-03', '2026-12-04'];
    expect(days.map(day => dailyQuestOffers(day, 1, 'run').map(offer => offer.difficulty))).toEqual([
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

  it('keeps swimming at a single 500 m target and 200 XP', () => {
    expect(dailyQuestOffers('2026-12-02', 10, 'swim')).toMatchObject([
      { type: 'swim', targetMeters: 500, rewardXp: 200 },
    ]);
  });
});
