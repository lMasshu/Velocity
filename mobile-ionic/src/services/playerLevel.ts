import { formatMetricNumber } from "./formatMetricNumber";
import {
  formatProgressPoints,
  type ProgressPointsOptions,
} from "./progressPoints";

/** XP nécessaire pour passer un niveau (même règle que l'API : niveau = XP / 1000 + 1). */
export const XP_PER_LEVEL = 1000;

/** Espace insécable : « 820 / 1 000 pts » ne se coupe pas autour de la barre oblique. */
const NBSP = "\u00a0";

const SHORT_FORM: ProgressPointsOptions = { form: "short" };

/** Texte d'une jauge de niveau : forme courte affichée, forme longue lue par les lecteurs d'écran. */
export interface LevelGaugeText {
  short: string;
  long: string;
}

export interface LevelProgress {
  level: number;
  /** XP gagnée depuis le début du niveau actuel. */
  xpInLevel: number;
  /** XP restante avant le niveau suivant. */
  xpToNextLevel: number;
  /** Avancement dans le niveau actuel, de 0 à 100. */
  percent: number;
}

/** Niveau et progression dans le niveau à partir de l'XP totale du joueur. */
export function levelProgress(totalExperience: number): LevelProgress {
  const xp = Number.isFinite(totalExperience)
    ? Math.max(0, Math.floor(totalExperience))
    : 0;
  const xpInLevel = xp % XP_PER_LEVEL;
  return {
    level: Math.floor(xp / XP_PER_LEVEL) + 1,
    xpInLevel,
    xpToNextLevel: XP_PER_LEVEL - xpInLevel,
    percent: Math.round((xpInLevel / XP_PER_LEVEL) * 100),
  };
}

/** Points acquis dans le niveau : « 820 / 1 000 pts », lu « 820 points de progression sur 1 000 ». */
export function levelPointsText(progress: LevelProgress): LevelGaugeText {
  const inLevel = formatMetricNumber(progress.xpInLevel);
  const perLevel = formatProgressPoints(XP_PER_LEVEL, SHORT_FORM);

  return {
    short: `${inLevel}${NBSP}/${NBSP}${perLevel}`,
    long: `${formatProgressPoints(progress.xpInLevel)} sur ${formatMetricNumber(XP_PER_LEVEL)}`,
  };
}

/** Reste avant le niveau suivant : « 180 pts avant le niveau 9 », lu en toutes lettres. */
export function nextLevelText(progress: LevelProgress): LevelGaugeText {
  const nextLevel = `avant le niveau ${progress.level + 1}`;

  return {
    short: `${formatProgressPoints(progress.xpToNextLevel, SHORT_FORM)} ${nextLevel}`,
    long: `${formatProgressPoints(progress.xpToNextLevel)} ${nextLevel}`,
  };
}
