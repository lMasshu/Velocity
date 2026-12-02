import type { ActivityType } from '../entities/activity.js';

const questTypes = ['loop', 'poi', 'distance'] as const;
const difficulties = {
  easy: { label: 'Accessible', multiplier: 0.8, rewardXp: 175 },
  medium: { label: 'Intermédiaire', multiplier: 1, rewardXp: 200 },
  hard: { label: 'Soutenu', multiplier: 1.2, rewardXp: 225 },
} as const;
export type QuestDifficulty = keyof typeof difficulties;

const rotation: readonly (readonly QuestDifficulty[])[] = [
  ['hard', 'easy', 'medium'],
  ['easy', 'medium', 'hard'],
  ['medium', 'hard', 'easy'],
];
const rotationStart = Date.parse('2026-12-02');
const levelThresholds = [5, 10] as const;
const runningTargets = {
  loop: [1500, 1500, 3000],
  poi: [1500, 3000, 5000],
  distance: [3000, 5000, 8000],
} as const;
const trailTargets = [3000, 5000, 8000] as const;
const sportTargets = {
  walk: [1500, 3000, 5000],
  hike: trailTargets,
  trail: trailTargets,
  bike: [12000, 20000, 30000],
  mtb: [10000, 18000, 25000],
  'cross-country-ski': [5000, 10000, 15000],
} as const;
const swimOffer = { type: 'swim', targetMeters: 500, rewardXp: 200 } as const;
// Checkpoints give a straight-line lower bound, not the routed distance.
export const minimumCheckpointRatio = 0.35;

export function dailyQuestOffers(day: string, playerLevel: number, sport: ActivityType) {
  if (sport === 'swim') return [swimOffer];

  const tier = playerLevel >= levelThresholds[1] ? 2 : playerLevel >= levelThresholds[0] ? 1 : 0;
  const daysSinceStart = (Date.parse(day) - rotationStart) / 86_400_000;
  const row = rotation[((daysSinceStart % rotation.length) + rotation.length) % rotation.length];
  return questTypes.map((type, index) => {
    const difficulty = row[index];
    const { label, multiplier, rewardXp } = difficulties[difficulty];
    const targets = sport === 'run' ? runningTargets[type] : sportTargets[sport];
    return { type, difficulty, label, targetMeters: Math.round(targets[tier] * multiplier), rewardXp };
  });
}
