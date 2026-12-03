import { achievementViews, type AchievementFacts, type ClaimReceipt } from './achievements.js';

/** De la plus rare à la plus commune, comme la collection du profil. */
const RARITIES = ['legendary', 'epic', 'rare', 'uncommon', 'common'] as const;
type Rarity = (typeof RARITIES)[number];

/** Trophée débloqué, présenté sur le profil d'un autre joueur. */
export interface ShowcaseTrophy {
  id: string;
  name: string;
  description: string;
  rarity: Rarity;
  /** Discipline du trophée ; `null` pour un trophée toutes disciplines. */
  sport: string | null;
}

/** Record personnel et la discipline où il a été établi. */
export interface SportRecord {
  sport: string;
  value: number;
}

export interface AchievementShowcase {
  /** Trophées débloqués : le meilleur palier de chaque famille, du plus rare au plus commun. */
  trophies: ShowcaseTrophy[];
  /** Nombre de cartes de la collection (une par famille de paliers ou trophée isolé). */
  collectionSize: number;
  exploits: {
    /** Plus longue sortie, en mètres. */
    longestDistance: SportRecord | null;
    /** Plus gros dénivelé positif en une sortie, en mètres. */
    biggestClimb: SportRecord | null;
    /** Plus longue série de semaines consécutives avec au moins une sortie. */
    bestWeeklyStreak: number;
    questsCompleted: number;
  };
}

type View = ReturnType<typeof achievementViews>[number];

/**
 * Vitrine publique des accomplissements d'un joueur. Elle ne contient ni la progression
 * des trophées verrouillés ni les dates d'obtention : seulement ce qui est acquis et
 * les records, pour ne pas exposer le détail de l'historique.
 */
export function achievementShowcase(
  facts: AchievementFacts,
  claims: ReadonlyMap<string, ClaimReceipt>,
): AchievementShowcase {
  const cardKeys = new Set<string>();
  const unlocked = new Map<string, View>();

  // Tri stable par objectif : dans une famille, le dernier palier atteint est le meilleur
  // (à objectif égal, l'ordre du catalogue suit l'ordre réel des paliers).
  const views = [...achievementViews(facts, claims)].sort((a, b) => a.target - b.target);
  for (const view of views) {
    const key = view.familyId ? `famille:${view.familyId}` : view.id;
    cardKeys.add(key);
    if (view.status !== 'locked') unlocked.set(key, view);
  }

  const trophies = [...unlocked.values()].map(toShowcaseTrophy).sort(
    (a, b) => RARITIES.indexOf(a.rarity) - RARITIES.indexOf(b.rarity) || a.name.localeCompare(b.name, 'fr'),
  );

  return {
    trophies,
    collectionSize: cardKeys.size,
    exploits: {
      longestDistance: bestSportRecord(facts, 'longest'),
      biggestClimb: bestSportRecord(facts, 'highestClimb'),
      bestWeeklyStreak: positiveInteger(facts.consecutiveWeeks),
      questsCompleted: positiveInteger(facts.questsCompleted),
    },
  };
}

function toShowcaseTrophy(view: View): ShowcaseTrophy {
  return {
    id: view.id,
    name: view.name,
    description: view.description,
    rarity: isRarity(view.rarity) ? view.rarity : 'common',
    sport: view.sport ?? null,
  };
}

function isRarity(value: unknown): value is Rarity {
  return RARITIES.some((rarity) => rarity === value);
}

/** Meilleure valeur d'une mesure « en une sortie » parmi les disciplines pratiquées. */
function bestSportRecord(facts: AchievementFacts, metric: 'longest' | 'highestClimb'): SportRecord | null {
  let best: SportRecord | null = null;
  for (const [sport, stats] of Object.entries(facts.sports ?? {})) {
    const value = positiveInteger(stats?.[metric]);
    if (value > 0 && (!best || value > best.value)) best = { sport, value };
  }
  return best;
}

/** Les agrégats SQL peuvent être nuls (aucune sortie) : ramenés à un entier positif. */
function positiveInteger(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}
