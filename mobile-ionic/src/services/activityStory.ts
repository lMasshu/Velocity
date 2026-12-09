import { formatMetricNumber } from "./formatMetricNumber";
import type { OutingFacts } from "./activityDetailModel";

/**
 * « La sortie en chiffres » : quelques mesures traduites en images parlantes, à la
 * manière d'un bilan annuel. Chaque mesure a plusieurs images possibles ; la sortie en
 * choisit une selon son heure de départ, donc deux sorties ne racontent pas la même chose
 * mais une sortie raconte toujours la même chose. Le détail s'affiche aussi aux amis :
 * phrases impersonnelles, sans tutoiement, en vocabulaire sportif (#149).
 */
export type StoryTopic = "distance" | "climb" | "duration" | "speed" | "moving";

export interface StoryLine {
  /** Mesure racontée, une ligne au plus par mesure : clé React et tests. */
  id: StoryTopic;
  /** Le chiffre mis en avant (« 53 », « 8 », « 92 % »). */
  value: string;
  /** La phrase qui le suit. */
  text: string;
}

/**
 * Une image : la mesure divisée par `size` donne le chiffre, suivi de `one` (moins de 2)
 * ou de `many`. Retenue seulement si le chiffre tombe entre `min` et `max`, pour éviter
 * « 0,1 marathon » comme « 40 000 baguettes ».
 */
interface Comparison {
  size: number;
  one: string;
  many: string;
  min?: number;
  max?: number;
}

/** Ordres de grandeur arrondis, assez connus pour parler d'eux-mêmes. */
const DISTANCE_COMPARISONS: Comparison[] = [
  {
    size: 0.65,
    one: "baguette mise bout à bout.",
    many: "baguettes mises bout à bout.",
    max: 2000,
  },
  {
    size: 12,
    one: "longueur de bus.",
    many: "longueurs de bus mises bout à bout.",
    max: 300,
  },
  {
    size: 23.77,
    one: "longueur de court de tennis.",
    many: "longueurs de court de tennis.",
    max: 300,
  },
  {
    size: 50,
    one: "longueur de bassin olympique.",
    many: "longueurs de bassin olympique, sans se mouiller.",
    max: 300,
  },
  {
    size: 105,
    one: "terrain de football parcouru.",
    many: "terrains de football parcourus.",
    max: 200,
  },
  {
    size: 330,
    one: "tour Eiffel couchée.",
    many: "tours Eiffel couchées bout à bout.",
    max: 150,
  },
  {
    size: 400,
    one: "tour de piste d'athlétisme.",
    many: "tours de piste d'athlétisme.",
    max: 150,
  },
  {
    size: 1910,
    one: "avenue des Champs-Élysées.",
    many: "fois l'avenue des Champs-Élysées.",
  },
  {
    size: 21_097.5,
    one: "semi-marathon.",
    many: "semi-marathons.",
    min: 0.5,
  },
  {
    size: 33_000,
    one: "traversée de la Manche, de Douvres à Calais.",
    many: "traversées de la Manche, de Douvres à Calais.",
    min: 0.5,
  },
  {
    size: 42_195,
    one: "marathon.",
    many: "marathons mis bout à bout.",
    min: 0.5,
  },
];

const CLIMB_COMPARISONS: Comparison[] = [
  {
    size: 0.17,
    one: "marche d'escalier.",
    many: "marches d'escalier gravies.",
    max: 5000,
  },
  {
    size: 3,
    one: "étage gravi, sans ascenseur.",
    many: "étages gravis, sans ascenseur.",
    min: 1,
  },
  {
    size: 5,
    one: "girafe à escalader.",
    many: "girafes empilées à escalader.",
    min: 1,
  },
  {
    size: 50,
    one: "arc de triomphe gravi.",
    many: "fois la hauteur de l'arc de triomphe.",
  },
  {
    size: 330,
    one: "tour Eiffel gravie.",
    many: "fois la hauteur de la tour Eiffel en montée.",
  },
  {
    size: 4806,
    one: "mont Blanc, du niveau de la mer au sommet.",
    many: "monts Blancs, du niveau de la mer au sommet.",
    min: 0.5,
  },
];

const DURATION_COMPARISONS: Comparison[] = [
  {
    size: 180,
    one: "œuf à la coque.",
    many: "œufs à la coque cuits pendant l'effort.",
  },
  {
    size: 210,
    one: "chanson écoutée.",
    many: "chansons de 3 min 30 écoutées pendant l'effort.",
  },
  {
    size: 45 * 60,
    one: "mi-temps de football.",
    many: "mi-temps de football.",
  },
  {
    size: 2 * 3600,
    one: "film regardé en entier.",
    many: "films d'affilée.",
  },
];

/** En km/h, ordres de grandeur. */
const SPEED_COMPARISONS: Comparison[] = [
  {
    size: 0.0036,
    one: "fois la vitesse d'un escargot.",
    many: "fois plus vite qu'un escargot.",
  },
  {
    size: 0.3,
    one: "fois la vitesse d'une tortue.",
    many: "fois plus vite qu'une tortue.",
  },
  {
    size: 5,
    one: "fois l'allure d'un marcheur.",
    many: "fois plus vite qu'un marcheur.",
    min: 1.5,
  },
];

const MIN_COUNT = 1;
const MAX_COUNT = 10_000;

/** Le nombre arrondi, avec une décimale sous 10 (« 2,5 tours »). */
function roundedCount(value: number): number {
  return value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
}

/** Les images retenues pour une mesure, dans l'ordre du tableau. */
function lines(
  id: StoryTopic,
  measure: number,
  comparisons: Comparison[],
): StoryLine[] {
  if (!Number.isFinite(measure) || measure <= 0) return [];

  return comparisons.flatMap(({ size, one, many, min, max }) => {
    const count = roundedCount(measure / size);
    if (count < (min ?? MIN_COUNT) || count > (max ?? MAX_COUNT)) return [];
    return [
      {
        id,
        value: formatMetricNumber(count),
        text: count >= 2 ? many : one,
      },
    ];
  });
}

/** Seulement quand l'appli a chronométré une vraie pause. */
function movingLines(facts: OutingFacts): StoryLine[] {
  const { showsPause, activeSeconds, elapsedSeconds } = facts;
  if (!showsPause || !(elapsedSeconds > 0) || !(activeSeconds > 0)) return [];

  const percent = Math.floor((activeSeconds / elapsedSeconds) * 100);
  if (percent >= 100) return [];
  return [
    {
      id: "moving",
      value: `${formatMetricNumber(percent)}\u00a0%`,
      text: "du temps passé en mouvement.",
    },
    {
      id: "moving",
      value: `${formatMetricNumber(100 - percent)}\u00a0%`,
      text: "du temps à reprendre son souffle, pas plus.",
    },
  ];
}

/** Toutes les images possibles, par mesure : ce que `storyLines` choisit. */
export function storyCandidates(
  facts: OutingFacts,
): Record<StoryTopic, StoryLine[]> {
  const hours = facts.activeSeconds / 3600;
  const kmPerHour =
    hours > 0 && facts.distanceMeters > 0
      ? facts.distanceMeters / 1000 / hours
      : NaN;

  return {
    distance: lines("distance", facts.distanceMeters, DISTANCE_COMPARISONS),
    climb: lines("climb", facts.elevationGainMeters, CLIMB_COMPARISONS),
    duration: lines("duration", facts.activeSeconds, DURATION_COMPARISONS),
    speed: lines("speed", kmPerHour, SPEED_COMPARISONS),
    moving: movingLines(facts),
  };
}

/** Empreinte stable d'une chaîne (FNV-1a 32 bits, brassée). */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  // Brassage final (murmur3) : sans lui, deux heures voisines tombent souvent sur
  // le même reste et racontent la même chose.
  value ^= value >>> 16;
  value = Math.imul(value, 0x85ebca6b);
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35);
  value ^= value >>> 16;
  return value >>> 0;
}

const TOPICS: StoryTopic[] = [
  "distance",
  "climb",
  "duration",
  "speed",
  "moving",
];
/** Assez pour varier, pas au point de noyer les statistiques. */
export const MAX_STORY_LINES = 4;

/**
 * Une image par mesure, tirée de la sortie (type et heure de départ). Les mesures
 * tournent aussi : avec cinq mesures possibles pour quatre places, celle qui reste de
 * côté change d'une sortie à l'autre ; la distance ouvre toujours.
 */
export function storyLines(facts: OutingFacts): StoryLine[] {
  const seed = hash(`${facts.activityType}|${facts.startedAt}`);
  const candidates = storyCandidates(facts);

  const picked = TOPICS.flatMap((topic, index) => {
    const options = candidates[topic];
    if (options.length === 0) return [];
    return [options[hash(`${seed}|${index}`) % options.length]];
  });
  if (picked.length <= MAX_STORY_LINES) return picked;

  const [first, ...others] = picked;
  const dropped = 1 + (seed % others.length);
  return [
    first,
    ...picked.slice(1).filter((_, index) => index + 1 !== dropped),
  ];
}
