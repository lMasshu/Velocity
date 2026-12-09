import type { Rarity } from './achievements.js';

/**
 * Récompenses cosmétiques (#168). Rien n'est stocké à leur déblocage : elles se déduisent
 * du niveau et des objectifs communs atteints, ce qui les rend rétroactives et idempotentes.
 * Seul le choix équipé est enregistré, sur le compte.
 */
export type RewardSlot = 'frame';

export type RewardCondition =
  | { kind: 'level'; target: number }
  /** Objectifs communs atteints (défis collectifs régionaux, national et événements) avec une contribution. */
  | { kind: 'objectives'; target: number };

export interface RewardDefinition {
  id: string;
  slot: RewardSlot;
  name: string;
  description: string;
  rarity: Rarity;
  condition: RewardCondition;
}

export interface RewardFacts {
  level: number;
  completedObjectives: number;
}

export interface EquippedRewards {
  frame: string | null;
}

const levelFrame = (target: number, rarity: Rarity): RewardDefinition => ({
  id: `frame-level-${target}`,
  slot: 'frame',
  name: `Cadre niveau ${target}`,
  description: `Atteindre le niveau ${target}.`,
  rarity,
  condition: { kind: 'level', target },
});

const objectivesFrame = (target: number, name: string, rarity: Rarity): RewardDefinition => ({
  id: `frame-objectives-${target}`,
  slot: 'frame',
  name,
  description: target === 1
    ? 'Contribuer à un objectif commun atteint.'
    : `Contribuer à ${target} objectifs communs atteints.`,
  rarity,
  condition: { kind: 'objectives', target },
});

/** Une seule série de cadres, de plus en plus rares : deux sources, le niveau et les objectifs communs. */
export const rewards: readonly RewardDefinition[] = [
  levelFrame(5, 'common'),
  levelFrame(10, 'common'),
  levelFrame(20, 'uncommon'),
  levelFrame(30, 'uncommon'),
  levelFrame(50, 'rare'),
  objectivesFrame(1, 'Cadre objectif commun', 'rare'),
  levelFrame(75, 'epic'),
  objectivesFrame(5, 'Cadre 5 objectifs communs', 'epic'),
  levelFrame(100, 'legendary'),
  objectivesFrame(15, 'Cadre 15 objectifs communs', 'legendary'),
];

export function findReward(id: string): RewardDefinition | undefined {
  return rewards.find((reward) => reward.id === id);
}

function factFor(condition: RewardCondition, facts: RewardFacts): number {
  return condition.kind === 'level' ? facts.level : facts.completedObjectives;
}

export function isRewardUnlocked(reward: RewardDefinition, facts: RewardFacts): boolean {
  return factFor(reward.condition, facts) >= reward.condition.target;
}

export interface RewardView {
  id: string;
  slot: RewardSlot;
  name: string;
  description: string;
  rarity: Rarity;
  unlocked: boolean;
  /** Avancement vers la condition, borné à la cible. */
  progress: number;
  target: number;
}

export function rewardViews(facts: RewardFacts): RewardView[] {
  return rewards.map((reward) => ({
    id: reward.id,
    slot: reward.slot,
    name: reward.name,
    description: reward.description,
    rarity: reward.rarity,
    unlocked: isRewardUnlocked(reward, facts),
    progress: Math.min(factFor(reward.condition, facts), reward.condition.target),
    target: reward.condition.target,
  }));
}

/** Récompenses dont le seuil est franchi en passant de `before` à `after`, pour les notifier une fois. */
export function crossedRewards(kind: RewardCondition['kind'], before: number, after: number): RewardDefinition[] {
  return rewards.filter(({ condition }) =>
    condition.kind === kind && before < condition.target && after >= condition.target);
}

/** Seuils d'une source de récompense, au format attendu par les requêtes SQL (`unnest`). */
export function rewardThresholds(kind: RewardCondition['kind']) {
  const matching = rewards.filter(({ condition }) => condition.kind === kind);
  return {
    ids: matching.map(({ id }) => id),
    names: matching.map(({ name }) => name),
    targets: matching.map(({ condition }) => condition.target),
  };
}
