/**
 * Repères d'entraînement calculés par le serveur (et non par le modèle, qui se trompe
 * sur les dates et les durées) : distance visée, délai avant la course, durée conseillée
 * du plan spécifique et pic de sortie longue.
 */
import { normalize } from './coachGuard.js';

export type RaceDistance = '5k' | '10k' | 'half' | 'marathon';

interface DistanceFacts {
  label: string;
  /** Durée habituelle d'un plan spécifique, en semaines. */
  planWeeks: [number, number];
  longRunPeak: string;
  /** Plus longue sortie utile pendant la préparation, en kilomètres. */
  longRunPeakKm: number;
  taper: string;
  /** Semaines d'affûtage avant la course. */
  taperWeeks: number;
  /** En dessous de ce délai, l'objectif est risqué pour un coureur peu entraîné. */
  minimumWeeks: number;
}

/** Repères couramment admis (FFA, plans de préparation classiques). */
export const DISTANCE_FACTS: Record<RaceDistance, DistanceFacts> = {
  '5k': {
    label: '5 km',
    planWeeks: [6, 8],
    longRunPeak: '7 à 10 km en endurance fondamentale',
    longRunPeakKm: 10,
    taperWeeks: 1,
    taper: '5 à 7 jours allégés avant la course',
    minimumWeeks: 3,
  },
  '10k': {
    label: '10 km',
    planWeeks: [8, 10],
    longRunPeak: '12 à 15 km en endurance fondamentale',
    longRunPeakKm: 15,
    taperWeeks: 1,
    taper: 'environ 1 semaine allégée avant la course',
    minimumWeeks: 5,
  },
  half: {
    label: 'semi-marathon (21,1 km)',
    planWeeks: [10, 12],
    longRunPeak: '16 à 20 km, atteints 2 à 3 semaines avant la course',
    longRunPeakKm: 20,
    taperWeeks: 2,
    taper: '10 à 14 jours allégés avant la course',
    minimumWeeks: 8,
  },
  marathon: {
    label: 'marathon (42,195 km)',
    planWeeks: [16, 18],
    longRunPeak: '30 à 32 km (3 h maximum), atteints 3 à 4 semaines avant la course',
    longRunPeakKm: 32,
    taperWeeks: 3,
    taper: '2 à 3 semaines allégées avant la course',
    minimumWeeks: 12,
  },
};

/** Distance de course à pied évoquée dans le texte, sinon `null`. */
export function detectRaceDistance(text: string): RaceDistance | null {
  const t = normalize(text);
  if (/semi|21[,.]1|half/.test(t)) return 'half';
  if (/marathon|42 ?km/.test(t)) return 'marathon';
  if (/(?:^|\D)10 ?(?:km|k\b|kilometres?)/.test(t)) return '10k';
  if (/(?:^|\D)5 ?(?:km|k\b|kilometres?)/.test(t)) return '5k';
  return null;
}

const MONTHS = [
  'janvier',
  'fevrier',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'aout',
  'septembre',
  'octobre',
  'novembre',
  'decembre',
];

/**
 * Date de course évoquée dans le message : « dans 6 semaines », « dans 3 mois »,
 * « le 12 avril (2027) », « en mars 2027 », « fin mai »… `null` si aucune.
 * Sans année, la prochaine occurrence est retenue.
 */
export function parseRaceDate(text: string, now: Date): Date | null {
  const t = normalize(text);
  const relative = /dans (\d{1,3}) (jours?|semaines?|mois)/.exec(t);
  if (relative) {
    const n = Number(relative[1]);
    const days = relative[2].startsWith('jour') ? n : relative[2].startsWith('sem') ? n * 7 : n * 30;
    return new Date(now.getTime() + days * 86_400_000);
  }

  const monthPattern = MONTHS.join('|');
  // Mois en mot entier : « mai » ne doit pas être trouvé dans « maintenant ».
  const exact = new RegExp(
    `(?:^|\\D)(\\d{1,2})(?:er)? (${monthPattern})(?![a-z])(?: (\\d{4}))?`,
  ).exec(t);
  const loose = new RegExp(
    `(?:^|[^a-z])(?:(debut|mi|fin)(?: de| d')?[- ]?)?(${monthPattern})(?![a-z])(?: (\\d{4}))?`,
  ).exec(t);
  let day: number;
  let month: number;
  let year: number | null;
  if (exact) {
    day = Number(exact[1]);
    month = MONTHS.indexOf(exact[2]);
    year = exact[3] ? Number(exact[3]) : null;
  } else if (loose) {
    day = loose[1] === 'debut' ? 5 : loose[1] === 'fin' ? 25 : 15;
    month = MONTHS.indexOf(loose[2]);
    year = loose[3] ? Number(loose[3]) : null;
  } else {
    return null;
  }
  if (day < 1 || day > 31) return null;

  const candidate = new Date(Date.UTC(year ?? now.getUTCFullYear(), month, day, 9));
  if (year === null && candidate.getTime() < now.getTime()) {
    candidate.setUTCFullYear(candidate.getUTCFullYear() + 1);
  }
  return candidate;
}

/** « 1er mars 2027 », « 15 mars 2027 ». */
export function frDate(date: Date): string {
  const text = dateFr.format(date);
  return text.startsWith('1 ') ? `1er ${text.slice(2)}` : text;
}

export function weeksBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / (7 * 86_400_000));
}

const dateFr = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
