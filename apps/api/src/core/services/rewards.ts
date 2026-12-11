import type { Rarity } from './achievements.js';
import { regions, type Region } from './regions.js';

/**
 * Récompenses cosmétiques (#168). Rien n'est stocké à leur déblocage : elles se déduisent
 * du niveau et des objectifs communs atteints, ce qui les rend rétroactives et idempotentes.
 * Le cadre et la bannière équipés sont enregistrés sur le compte ; la palette et le marqueur
 * de carte, propres à l'appareil, restent dans l'application, qui vérifie seulement qu'ils
 * sont débloqués.
 */
export type RewardSlot = 'frame' | 'banner' | 'palette' | 'marker';

export type RewardCondition =
  | { kind: 'level'; target: number }
  /** Objectifs communs atteints (défis collectifs régionaux, national et événements) avec une contribution. */
  | { kind: 'objectives'; target: number }
  /** Objectifs nationaux atteints avec une contribution. */
  | { kind: 'national'; target: number }
  /** Objectif commun d'un événement de l'administration, atteint avec une contribution. */
  | { kind: 'event'; raidId: string; target: 1 }
  /** Objectif commun d'un défi régional de cette région, atteint avec une contribution. */
  | { kind: 'region'; regionCode: string; target: 1 }
  /** Nombre de régions dont un défi régional a été atteint avec une contribution. */
  | { kind: 'regions'; target: number };

export interface RewardDefinition {
  id: string;
  slot: RewardSlot;
  name: string;
  description: string;
  rarity: Rarity;
  condition: RewardCondition;
  /** Image téléversée par l'administration, pour la bannière d'un événement. */
  imageUrl?: string | null;
}

/** Événement de l'administration atteint, auquel le joueur a contribué. */
export interface CompletedEvent {
  raidId: string;
  name: string;
  imageUrl: string | null;
}

export interface RewardFacts {
  level: number;
  completedObjectives: number;
  completedNational: number;
  completedEvents: readonly CompletedEvent[];
  /** Codes des régions dont un défi régional atteint a reçu une contribution du joueur. */
  completedRegions: readonly string[];
}

export interface EquippedRewards {
  frame: string | null;
  banner: string | null;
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

/** Palette régionale : ne change que les accents de l'application, choisie sur l'appareil. */
const regionalPalette = ({ code, name }: Region): RewardDefinition => ({
  id: `palette-region-${code}`,
  slot: 'palette',
  name: `Palette ${name}`,
  description: `Contribuer à un défi collectif « ${name} » dont l’objectif commun est atteint.`,
  rarity: 'rare',
  condition: { kind: 'region', regionCode: code, target: 1 },
});

/** Marqueur de position de la carte d'enregistrement, selon le nombre de régions atteintes. */
const regionsMarker = (target: number, name: string, rarity: Rarity): RewardDefinition => ({
  id: `marker-regions-${target}`,
  slot: 'marker',
  name,
  description: target === regions.length
    ? `Contribuer à un défi collectif atteint dans chacune des ${target} régions.`
    : `Contribuer à un défi collectif atteint dans ${target} régions différentes.`,
  rarity,
  condition: { kind: 'regions', target },
});

export const FRANCE_BANNER_ID = 'banner-france';
const EVENT_BANNER_PREFIX = 'banner-event-';

/**
 * Catalogue fixe. Les bannières d'événement s'y ajoutent par joueur (`playerCatalogue`) :
 * une par événement atteint, elles n'existent qu'une fois débloquées.
 */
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
  {
    id: FRANCE_BANNER_ID,
    slot: 'banner',
    name: 'Bannière France',
    description: 'Contribuer à un objectif national atteint.',
    rarity: 'rare',
    condition: { kind: 'national', target: 1 },
  },
  ...regions.map(regionalPalette),
  regionsMarker(2, 'Marqueur Balise', 'rare'),
  regionsMarker(5, 'Marqueur Comète', 'epic'),
  regionsMarker(regions.length, 'Marqueur Boussole d’or', 'legendary'),
];

function eventBanner(event: CompletedEvent): RewardDefinition {
  return {
    id: `${EVENT_BANNER_PREFIX}${event.raidId}`,
    slot: 'banner',
    name: `Bannière ${event.name}`,
    description: `Contribuer à l’objectif commun de l’événement « ${event.name} ».`,
    rarity: 'epic',
    condition: { kind: 'event', raidId: event.raidId, target: 1 },
    imageUrl: event.imageUrl,
  };
}

/** Catalogue d'un joueur : le catalogue fixe, plus une bannière par événement qu'il a fait atteindre. */
export function playerCatalogue(facts: RewardFacts): RewardDefinition[] {
  return [...rewards, ...facts.completedEvents.map(eventBanner)];
}

const EVENT_BANNER_ID = /^banner-event-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Identifiant possible pour un emplacement : du catalogue fixe, ou bannière d'événement bien
 * formée. Une bannière d'événement n'existe que pour ses contributeurs : pour les autres, elle
 * est verrouillée, pas inconnue.
 */
export function isKnownRewardId(slot: RewardSlot, id: string): boolean {
  if (slot === 'banner' && EVENT_BANNER_ID.test(id)) return true;
  return rewards.some((reward) => reward.id === id && reward.slot === slot);
}

export function findReward(id: string, facts: RewardFacts): RewardDefinition | undefined {
  return playerCatalogue(facts).find((reward) => reward.id === id);
}

function factFor(condition: RewardCondition, facts: RewardFacts): number {
  switch (condition.kind) {
    case 'level':
      return facts.level;
    case 'objectives':
      return facts.completedObjectives;
    case 'national':
      return facts.completedNational;
    case 'event':
      return facts.completedEvents.some(({ raidId }) => raidId === condition.raidId) ? 1 : 0;
    case 'region':
      return facts.completedRegions.includes(condition.regionCode) ? 1 : 0;
    case 'regions':
      return facts.completedRegions.length;
  }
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
  imageUrl?: string | null;
}

export function rewardViews(facts: RewardFacts): RewardView[] {
  return playerCatalogue(facts).map((reward) => ({
    id: reward.id,
    slot: reward.slot,
    name: reward.name,
    description: reward.description,
    rarity: reward.rarity,
    unlocked: isRewardUnlocked(reward, facts),
    progress: Math.min(factFor(reward.condition, facts), reward.condition.target),
    target: reward.condition.target,
    ...(reward.imageUrl !== undefined ? { imageUrl: reward.imageUrl } : {}),
  }));
}

/** Bannière affichée sur un profil : celle équipée, si elle est toujours débloquée. */
export interface BannerView {
  id: string;
  name: string;
  imageUrl: string | null;
}

export function equippedBannerView(facts: RewardFacts, equipped: EquippedRewards): BannerView | null {
  const reward = equipped.banner ? findReward(equipped.banner, facts) : undefined;
  if (!reward || reward.slot !== 'banner' || !isRewardUnlocked(reward, facts)) return null;
  return { id: reward.id, name: reward.name, imageUrl: reward.imageUrl ?? null };
}

/** Récompenses dont le seuil est franchi en passant de `before` à `after`, pour les notifier une fois. */
export function crossedRewards(kind: RewardCondition['kind'], before: number, after: number): RewardDefinition[] {
  return rewards.filter(({ condition }) =>
    condition.kind === kind && before < condition.target && after >= condition.target);
}

/** Récompenses débloquées par le passage des faits `before` aux faits `after`. */
export function newlyUnlockedRewards(before: RewardFacts, after: RewardFacts): RewardDefinition[] {
  return playerCatalogue(after).filter((reward) =>
    isRewardUnlocked(reward, after) && !isRewardUnlocked(reward, before));
}
