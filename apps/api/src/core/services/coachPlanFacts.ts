/**
 * Repères d'entraînement calculés par le serveur (et non par le modèle, qui se trompe
 * sur les dates et les durées) : distance visée, délai avant la course, durée conseillée
 * du plan spécifique et pic de sortie longue. Ils sont injectés tels quels dans la consigne.
 */
import type { CoachGoal } from '../entities/player.js';
import { normalize } from './coachGuard.js';

export type RaceDistance = '5k' | '10k' | 'half' | 'marathon';

interface DistanceFacts {
  label: string;
  /** Durée habituelle d'un plan spécifique, en semaines. */
  planWeeks: [number, number];
  longRunPeak: string;
  taper: string;
  /** En dessous de ce délai, l'objectif est risqué pour un coureur peu entraîné. */
  minimumWeeks: number;
}

/** Repères couramment admis (FFA, plans de préparation classiques). */
export const DISTANCE_FACTS: Record<RaceDistance, DistanceFacts> = {
  '5k': {
    label: '5 km',
    planWeeks: [6, 8],
    longRunPeak: '7 à 10 km en endurance fondamentale',
    taper: '5 à 7 jours allégés avant la course',
    minimumWeeks: 3,
  },
  '10k': {
    label: '10 km',
    planWeeks: [8, 10],
    longRunPeak: '12 à 15 km en endurance fondamentale',
    taper: 'environ 1 semaine allégée avant la course',
    minimumWeeks: 5,
  },
  half: {
    label: 'semi-marathon (21,1 km)',
    planWeeks: [10, 12],
    longRunPeak: '16 à 20 km, atteints 2 à 3 semaines avant la course',
    taper: '10 à 14 jours allégés avant la course',
    minimumWeeks: 8,
  },
  marathon: {
    label: 'marathon (42,195 km)',
    planWeeks: [16, 18],
    longRunPeak: '30 à 32 km (3 h maximum), atteints 3 à 4 semaines avant la course',
    taper: '2 à 3 semaines allégées avant la course',
    minimumWeeks: 12,
  },
};

const GOAL_DISTANCE: Partial<Record<CoachGoal, RaceDistance>> = {
  '5k': '5k',
  '10k': '10k',
  'half-marathon': 'half',
  marathon: 'marathon',
};

/** Distance demandée dans le message, sinon celle de l'objectif déclaré. */
export function detectRaceDistance(text: string, goal?: CoachGoal): RaceDistance | null {
  const t = normalize(text);
  if (/semi|21[,.]1|half/.test(t)) return 'half';
  if (/marathon|42 ?km/.test(t)) return 'marathon';
  if (/(?:^|\D)10 ?(?:km|k\b|kilometres?)/.test(t)) return '10k';
  if (/(?:^|\D)5 ?(?:km|k\b|kilometres?)/.test(t)) return '5k';
  return (goal && GOAL_DISTANCE[goal]) ?? null;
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
function frDate(date: Date): string {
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

export interface PlanContext {
  text: string;
  goal?: CoachGoal;
  now: Date;
  /** Sorties et kilomètres des 7 derniers jours (pour repérer un débutant ou une reprise). */
  workoutsLast7Days: number;
  kmLast7Days: number;
}

/** Faits à respecter pour un programme, rédigés pour la consigne du modèle. */
export function buildPlanFacts(ctx: PlanContext): string[] {
  const facts: string[] = [];
  const distance = detectRaceDistance(ctx.text, ctx.goal);
  const raceDate = parseRaceDate(ctx.text, ctx.now);
  const declaredBeginner = /jamais couru|debut(?:e|ant)|reprise|reprendre|je n'ai jamais/.test(
    normalize(ctx.text),
  );

  if (!distance) {
    facts.push(
      "Distance de course non précisée : demande-la en une phrase avant de détailler un plan, ou donne seulement des principes généraux.",
    );
  } else {
    const d = DISTANCE_FACTS[distance];
    facts.push(
      `Course visée : ${d.label}. Plan spécifique habituel : ${d.planWeeks[0]} à ${d.planWeeks[1]} semaines.`,
      `Pic de sortie longue : ${d.longRunPeak}. Affûtage : ${d.taper}.`,
    );

    if (raceDate) {
      const weeks = weeksBetween(ctx.now, raceDate);
      const when = frDate(raceDate);
      if (weeks <= 0) {
        facts.push(`La date indiquée (${when}) semble passée ou trop proche : demande la date exacte.`);
      } else if (weeks > d.planWeeks[1]) {
        const start = new Date(raceDate.getTime() - d.planWeeks[1] * 7 * 86_400_000);
        facts.push(
          `Course vers le ${when}, dans environ ${weeks} semaines : c'est plus long qu'un plan spécifique.`,
          `Jusqu'au ${frDate(start)}, phase de base : 2 à 3 sorties faciles par semaine, volume en hausse de 10 % maximum par semaine.`,
          `À partir du ${frDate(start)} : plan spécifique de ${d.planWeeks[1]} semaines.`,
        );
      } else if (weeks >= d.planWeeks[0]) {
        facts.push(`Course vers le ${when}, dans ${weeks} semaines : le plan spécifique commence maintenant.`);
      } else if (weeks >= d.minimumWeeks) {
        facts.push(
          `Course vers le ${when}, dans ${weeks} semaines seulement : plan raccourci, priorité à la régularité, aucune hausse de volume brutale.`,
        );
      } else {
        facts.push(
          `Course vers le ${when}, dans ${weeks} semaine(s) : délai trop court pour préparer un ${d.label} sans risque de blessure. Dis-le clairement et propose une distance plus courte ou une date plus lointaine.`,
        );
      }
    }
  }

  const walkRun =
    'commencer par 3 séances de course-marche alternée (ex. 1 min de course / 1 min 30 de marche, 20 à 30 min), sans fractionné ni allure spécifique les premières semaines';
  if (declaredBeginner) {
    facts.push(`L'athlète débute ou reprend : ${walkRun}.`);
  } else if (ctx.workoutsLast7Days === 0) {
    facts.push(
      `Aucune sortie enregistrée ces 7 derniers jours, niveau inconnu : s'il débute ou reprend, ${walkRun} ; sinon, reprendre avec des sorties faciles avant les séances spécifiques.`,
    );
  } else {
    facts.push(
      `Volume actuel : ${ctx.workoutsLast7Days} sortie(s) et ${ctx.kmLast7Days} km sur 7 jours. Ne pas augmenter le volume hebdomadaire de plus de 10 % par semaine ; 1 semaine allégée (-20 à -30 %) toutes les 3 à 4 semaines.`,
    );
  }
  return facts;
}

const SHORTER_GOAL: Record<RaceDistance, string> = {
  marathon: 'un 10 km ou un semi-marathon',
  half: 'un 10 km',
  '10k': 'un 5 km',
  '5k': 'un 5 km en alternant course et marche si besoin',
};

/**
 * Délai trop court pour la distance demandée : le serveur répond lui-même, sans le modèle
 * (qui avait tendance à refuser la question ou à proposer un plan dangereux).
 * `null` si l'objectif est réaliste ou si la distance ou la date sont inconnues.
 */
export function unrealisticGoalReply(
  username: string,
  ctx: Pick<PlanContext, 'text' | 'goal' | 'now'>,
): string | null {
  const distance = detectRaceDistance(ctx.text, ctx.goal);
  const raceDate = parseRaceDate(ctx.text, ctx.now);
  if (!distance || !raceDate) return null;
  const d = DISTANCE_FACTS[distance];
  const weeks = weeksBetween(ctx.now, raceDate);
  if (weeks <= 0 || weeks >= d.minimumWeeks) return null;

  const beginner = /jamais couru|debut(?:e|ant)|reprise|reprendre|je n'ai jamais/.test(
    normalize(ctx.text),
  );
  const later = frDate(new Date(ctx.now.getTime() + d.planWeeks[0] * 7 * 86_400_000));
  const lines = [
    `${username}, un ${d.label} dans ${weeks} semaine${weeks > 1 ? 's' : ''}, c'est trop court pour s'y préparer sans risque de blessure : il faut compter au moins ${d.minimumWeeks} semaines, idéalement ${d.planWeeks[0]} à ${d.planWeeks[1]}.`,
    '',
    'Je te propose plutôt :',
    `- de viser ${beginner ? 'un 5 km' : SHORTER_GOAL[distance]} à cette date ;`,
    `- ou de choisir un ${d.label} à partir du ${later} environ.`,
  ];
  if (beginner) {
    lines.push(
      '',
      'Comme tu débutes, commence par 3 séances par semaine de course-marche alternée (1 min de course / 1 min 30 de marche, 20 à 30 min).',
    );
  }
  lines.push('', 'Dis-moi ce que tu préfères et je te prépare le programme adapté.');
  return lines.join('\n');
}

const WEEK_MS = 7 * 86_400_000;
/** Semaines d'affûtage avant la course. */
const TAPER_WEEKS: Record<RaceDistance, number> = { '5k': 1, '10k': 1, half: 2, marathon: 3 };

/**
 * Calendrier daté écrit par le serveur et affiché tel quel au-dessus de la réponse du modèle
 * (qui mélangeait l'ordre des phases : affûtage avant le développement, course avant la fin…).
 * `null` sans distance connue, ou quand le délai est trop court (voir {@link unrealisticGoalReply}).
 */
export function buildPlanCalendar(ctx: Pick<PlanContext, 'text' | 'goal' | 'now'>): string | null {
  const distance = detectRaceDistance(ctx.text, ctx.goal);
  if (!distance) return null;
  const d = DISTANCE_FACTS[distance];
  const peak = d.longRunPeak.split(',')[0];
  const lines = [`Calendrier pour ton ${d.label} :`];

  const raceDate = parseRaceDate(ctx.text, ctx.now);
  if (!raceDate) {
    lines.push(
      `- Plan spécifique de ${d.planWeeks[0]} à ${d.planWeeks[1]} semaines avant la course.`,
      `- Sortie longue allongée progressivement jusqu'à ${peak}, une semaine allégée toutes les 3 à 4 semaines.`,
      `- Affûtage : ${d.taper}.`,
      '- Donne-moi la date de ta course et je te calcule les dates exactes.',
    );
    return lines.join('\n');
  }

  const weeks = weeksBetween(ctx.now, raceDate);
  if (weeks < d.minimumWeeks) return null;

  let start = ctx.now;
  let specific = weeks;
  if (weeks > d.planWeeks[1]) {
    specific = d.planWeeks[1];
    start = new Date(raceDate.getTime() - specific * WEEK_MS);
    lines.push(
      `- Jusqu'au ${frDate(start)} : phase de base, 2 à 3 sorties faciles par semaine, volume en hausse de 10 % maximum par semaine.`,
    );
  } else if (weeks < d.planWeeks[0]) {
    lines.push(`- Délai court (${weeks} semaines) : plan raccourci, sans hausse brutale du volume.`);
  }

  const taper = Math.min(TAPER_WEEKS[distance], Math.max(1, specific - 3));
  const build = specific - taper;
  const weekStart = (n: number) => new Date(start.getTime() + (n - 1) * WEEK_MS);
  const dayBefore = (date: Date) => new Date(date.getTime() - 86_400_000);
  const taperStart = weekStart(build + 1);

  lines.push(
    `- Du ${frDate(weekStart(1))} au ${frDate(dayBefore(taperStart))} (${build} semaines) : développement, sortie longue allongée progressivement jusqu'à ${peak}.`,
  );
  const recovery: string[] = [];
  for (let w = 4; w < build; w += 4) recovery.push(frDate(weekStart(w)));
  if (recovery.length > 0) {
    lines.push(
      `- Semaine${recovery.length > 1 ? 's' : ''} allégée${recovery.length > 1 ? 's' : ''} (volume -20 à -30 %) : à partir du ${recovery.join(', du ')}.`,
    );
  }
  lines.push(
    `- Du ${frDate(taperStart)} à la course (${taper} semaine${taper > 1 ? 's' : ''}) : affûtage, volume réduit de 30 à 50 %, pas de sortie longue.`,
    `- Course : ${frDate(raceDate)}.`,
  );
  return lines.join('\n');
}
