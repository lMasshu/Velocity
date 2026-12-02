import { expect, it } from 'vitest';
import type { AchievementFacts } from './achievements.js';
import { achievements, achievementViews } from './achievements.js';

it.each([
  ['bike-total', [75000, 500000, 2500000]],
  ['trail-total-climb', [750, 2000, 5000, 25000]],
  ['hike-total', [25000, 100000, 500000]],
  ['walk-total', [25000, 150000, 300000, 500000]],
  ['trail-largest-climb', [150, 500, 1000, 1500]],
  ['trail-distance', [10000, 20000, 30000]],
  ['mtb-total', [50000, 300000, 750000, 1500000]],
  ['sports-variety', [2, 3, 5, 7, 8]],
  ['ski-distance', [5000, 15000, 30000]],
  ['weekly-streak', [2, 4, 12]],
  ['walk-days', [7, 15, 30]],
  ['swim-days', [1, 5, 15, 30]],
  ['swim-distance', [400, 1000, 2000, 3000]],
  ['swim-total', [5000, 20000, 50000, 100000]],
  ['swim-duration', [1200, 2700, 5400]],
  ['quest-count', [1, 10, 25, 50]],
  ['quest-streak', [3, 7, 14]],
  ['quest-hard', [5, 10, 25]],
  ['ski-total', [25000, 100000, 200000]],
  ['mtb-total-climb', [1000, 5000, 10000]],
  ['mtb-duration', [3600, 7200, 14401]],
  ['bike-speed', [1, 1, 1]],
  ['trail-distance-climb', [1, 1, 1]],
  ['mtb-distance-climb', [1, 1, 1]],
] as const)('conserve les seuils de la famille %s', (familyId, targets) => {
  const tiers = achievements.filter((item) => item.familyId === familyId);
  expect(tiers.map(({ target }) => target)).toEqual(targets);
  expect(tiers[0]?.rarity).toBe('common');
});

it.each([[4999, 0], [21099, 2], [21100, 3], [42194, 4], [42195, 5]])(
  'débloque les paliers correspondant à un record de %s mètres',
  (longestRunMeters, count) => {
    const views = achievementViews({
      activityCount: 0, longestRunMeters, hasAppliedRaidDamage: false,
    }, new Map());
    expect(views.filter((view) => view.familyId && view.status === 'claimable')).toHaveLength(count);
  },
);

it('conserve le premier palier et mesure la progression vers 25 puis 50 sorties', () => {
  const views = achievementViews({
    activityCount: 24, longestRunMeters: 0, hasAppliedRaidDamage: false,
  }, new Map()).filter(({ familyId }) => familyId === 'activity-count');
  expect(views.map(({ name, status, progress, target }) => [name, status, progress, target])).toEqual([
    ['Régulier', 'claimable', 10, 10],
    ['Assidu', 'locked', 24, 25],
    ['Infatigable', 'locked', 24, 50],
  ]);
});

it('débloque les paliers de natation selon la séance et les jours nagés', () => {
  const views = achievementViews({
    activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false,
    sports: { swim: { longest: 1200, distance: 1200, days: 1, duration: 2400 } },
  } as unknown as AchievementFacts, new Map());
  expect(views.filter(({ sport, status }) => sport === 'swim' && status === 'claimable')
    .map(({ id }) => id)).toEqual(['first-swim', 'swim-400m', 'swim-1000m', 'swim-20min']);
});

it('débloque les trophées de quête selon le total, la difficulté et la série', () => {
  const views = achievementViews({
    activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false,
    questsCompleted: 30, questsByDifficulty: { easy: 10, medium: 10, hard: 10 }, questStreak: 3,
  }, new Map());
  expect(views.filter(({ status }) => status === 'claimable').map(({ id }) => id)).toEqual([
    'first-quest', 'quests-10', 'quests-25', 'quest-streak-3',
    'quest-easy-10', 'quest-medium-10', 'quest-hard-5', 'quest-hard-10',
  ]);
});

it('conserve un reçu du 20 km sans le transformer en semi-marathon', () => {
  const views = achievementViews({
    activityCount: 1, longestRunMeters: 20000, hasAppliedRaidDamage: false,
  }, new Map([['first-run-20k', {
    achievementId: 'first-run-20k', xpAwarded: 200, claimedAt: new Date('2026-03-01T12:00Z'),
  }]]));
  expect(views.find(({ id }) => id === 'first-run-20k')?.status).toBe('claimed');
  expect(views.find(({ id }) => id === 'first-run-half-marathon')?.status).toBe('locked');
});
