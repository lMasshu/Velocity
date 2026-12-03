import { describe, expect, it } from 'vitest';
import { achievementShowcase } from './achievementShowcase.js';
import { achievements, type AchievementFacts, type ClaimReceipt } from './achievements.js';

type SportStats = NonNullable<NonNullable<AchievementFacts['sports']>['run']>;

const noStats: SportStats = {
  longest: 0, distance: 0, elevation: 0, highestClimb: 0, duration: 0, days: 0, walks3k: 0,
  fastRides15k: 0, fastRides20k: 0, fastRides: 0, trailClimbs8k: 0, trailClimbs12k: 0, trailClimbs: 0,
  mtbClimbs15k: 0, mtbClimbs20k: 0, mtbClimbs: 0, earlyRuns: 0, eveningWalks: 0,
};
const stats = (values: Partial<SportStats>): SportStats => ({ ...noStats, ...values });

const newcomer: AchievementFacts = { activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false };
const noClaims = new Map<string, ClaimReceipt>();

describe('vitrine publique des accomplissements', () => {
  it('ne montre que les trophées acquis, un palier par famille, du plus rare au plus commun', () => {
    const showcase = achievementShowcase({
      ...newcomer,
      activityCount: 12,
      longestRunMeters: 10_500,
      consecutiveWeeks: 3,
      sports: { trail: stats({ longest: 12_000, highestClimb: 520 }) },
    }, noClaims);

    expect(showcase.trophies.map(({ id }) => id)).toEqual([
      'trail-climb-500', // Rare : le palier de 150 m de la même famille est masqué.
      'first-run-10k', // Peu commune : remplace le 5 km.
      'trail-10k', // Communes, par nom : Éclaireur, Le rythme, Premier pas, Régulier.
      'two-weeks',
      'first-activity',
      'ten-activities',
    ]);
    expect(showcase.trophies[0]).toEqual({
      id: 'trail-climb-500',
      name: 'Chèvre des montagnes',
      description: 'Gravir 500 m de D+ en une sortie trail.',
      rarity: 'rare',
      sport: 'trail',
    });
    // Un trophée sans rareté au catalogue s'affiche comme commun ; ni progression ni date.
    expect(showcase.trophies.find(({ id }) => id === 'first-activity')).toEqual({
      id: 'first-activity', name: 'Premier pas', description: 'Enregistrer une activité.',
      rarity: 'common', sport: null,
    });
  });

  it('compte une carte par famille de paliers ou trophée isolé', () => {
    const cards = new Set(achievements.map(({ id, familyId }) => familyId ?? id)).size;
    expect(achievementShowcase(newcomer, noClaims).collectionSize).toBe(cards);
  });

  it('retient le meilleur palier par objectif, y compris l’ancien palier de 20 km', () => {
    const legacy = new Map<string, ClaimReceipt>([
      ['first-run-20k', { achievementId: 'first-run-20k', claimedAt: new Date(), xpAwarded: 200 }],
    ]);
    const twenty = achievementShowcase({ ...newcomer, longestRunMeters: 20_500 }, legacy);
    expect(twenty.trophies.map(({ id }) => id)).toEqual(['first-run-20k']);

    const half = achievementShowcase({ ...newcomer, longestRunMeters: 25_000 }, legacy);
    expect(half.trophies.map(({ id }) => id)).toEqual(['first-run-half-marathon']);
    expect(half.collectionSize).toBe(twenty.collectionSize);
  });

  it('résume les records par discipline, la régularité et les quêtes', () => {
    const { exploits } = achievementShowcase({
      ...newcomer,
      activityCount: 9,
      consecutiveWeeks: 6,
      questsCompleted: 14,
      sports: {
        bike: stats({ longest: 52_300.4, highestClimb: 410 }),
        trail: stats({ longest: 12_000, highestClimb: 520 }),
        swim: stats({ longest: 1500 }),
      },
    }, noClaims);
    expect(exploits).toEqual({
      longestDistance: { sport: 'bike', value: 52_300 },
      biggestClimb: { sport: 'trail', value: 520 },
      bestWeeklyStreak: 6,
      questsCompleted: 14,
    });
  });

  it('reste vide pour un joueur qui débute', () => {
    expect(achievementShowcase(newcomer, noClaims)).toMatchObject({
      trophies: [],
      exploits: { longestDistance: null, biggestClimb: null, bestWeeklyStreak: 0, questsCompleted: 0 },
    });
  });
});
