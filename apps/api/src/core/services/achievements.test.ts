import { expect, it } from 'vitest';
import type { AchievementFacts, ClaimReceipt } from './achievements.js';
import { achievements, achievementViews, currentAchievementName } from './achievements.js';

/** Reçu de l'ancien palier du 20 km : `achievementViews` n'affiche ce trophée qu'avec lui. */
const firstRun20kClaim = new Map<string, ClaimReceipt>([['first-run-20k', {
  achievementId: 'first-run-20k', xpAwarded: 200, claimedAt: new Date('2026-03-01T12:00Z'),
}]]);

/** Mots de jeu de rôle bannis des trophées (#149), en mots entiers et sans tenir compte de la casse. */
const rpgWords = ['XP', 'quête', 'quêtes', 'raid', 'raids', 'boss', 'aventurier', 'aventuriers', 'guilde', 'guildes'];
const rpgVocabulary = new RegExp(`(?<![\\p{L}\\p{N}])(?:${rpgWords.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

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

it('débloque les trophées des défis du jour selon le total, la difficulté et la série', () => {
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
  }, firstRun20kClaim);
  expect(views.find(({ id }) => id === 'first-run-20k')?.status).toBe('claimed');
  expect(views.find(({ id }) => id === 'first-run-half-marathon')?.status).toBe('locked');
});

it.each([
  ['Apprenti aventurier', true],
  ['Terminer une quête quotidienne.', true],
  ['Habitué des quêtes', true],
  ['Infliger des dégâts à un boss.', true],
  ['Récupère son XP dans ton profil.', true],
  ['Classement de la Guilde', true],
  ['Premières bosses', false],
  ['Un raidillon avant l’arrivée', false],
  ['Une enquête de terrain', false],
])('repère le vocabulaire de jeu de rôle en mots entiers : « %s »', (text, found) => {
  expect(rpgVocabulary.test(text)).toBe(found);
});

it('nomme et décrit chaque trophée sans vocabulaire de jeu de rôle, ancien 20 km compris', () => {
  const views = achievementViews({
    activityCount: 0, longestRunMeters: 0, hasAppliedRaidDamage: false,
  }, firstRun20kClaim);
  expect(views).toHaveLength(achievements.length + 1);

  const flagged = views.flatMap(({ id, name, description }) =>
    [name, description].filter((text) => rpgVocabulary.test(text)).map((text) => `${id} : ${text}`));
  expect(flagged).toEqual([]);
});

it('précise que les paliers VTT distance et dénivelé se jouent en une sortie', () => {
  const tiers = achievements.filter(({ familyId }) => familyId === 'mtb-distance-climb');
  expect(tiers.map(({ name, description }) => [name, description])).toEqual([
    ['Première singletrack', 'Faire au moins 15 km avec plus de 150 m de D+ en une sortie VTT.'],
    ['Pilote des sentiers', 'Faire au moins 20 km avec plus de 250 m de D+ en une sortie VTT.'],
    ['Pilote tout-terrain', 'Faire au moins 25 km avec plus de 350 m de D+ en une sortie VTT.'],
  ]);
});

it('donne le nom actuel d’un trophée, ancien 20 km compris, et rien pour un identifiant inconnu', () => {
  expect(currentAchievementName('first-quest')).toBe('Premier défi du jour');
  expect(currentAchievementName('first-raid-hit')).toBe('Première contribution collective');
  expect(currentAchievementName('first-run-20k')).toBe('20 km');
  expect(currentAchievementName('trophee-retire')).toBeUndefined();
});
