import { SPORTS, type SportType } from "./activityStats";

/** Dernier sport choisi, proposé par défaut à la sortie suivante. */
export const LAST_SPORT_KEY = "stride_last_sport";

export function isSportType(value: unknown): value is SportType {
  return SPORTS.some((sport) => sport.id === value);
}

/**
 * Sports proposés au lancement d'une sortie enregistrée par le téléphone.
 * La natation n'y figure pas : elle n'arrive que d'une montre connectée.
 */
export const RECORDABLE_SPORTS: { id: SportType; label: string }[] = [
  { id: "run", label: "Course" },
  { id: "trail", label: "Trail" },
  { id: "bike", label: "Vélo" },
  { id: "mtb", label: "VTT" },
  { id: "walk", label: "Marche" },
  { id: "hike", label: "Randonnée" },
  { id: "cross-country-ski", label: "Ski de fond" },
];

export function isRecordableSport(value: unknown): value is SportType {
  return RECORDABLE_SPORTS.some((sport) => sport.id === value);
}

/** Sport mémorisé sur cet appareil, « run » par défaut (stockage indisponible compris). */
export function readLastSport(): SportType {
  try {
    const saved = localStorage.getItem(LAST_SPORT_KEY);
    return isSportType(saved) ? saved : "run";
  } catch {
    return "run";
  }
}

export function saveLastSport(sport: SportType): void {
  try {
    localStorage.setItem(LAST_SPORT_KEY, sport);
  } catch {
    // Préférence de confort : sans stockage, on repartira sur « Course ».
  }
}

/**
 * Convertit une allure « m:ss » (min/km) en vitesse « 23,4 » (km/h) pour le vélo.
 * Renvoie « -- » si l'allure n'est pas disponible.
 */
export function paceToSpeedKmh(pace: string): string {
  const match = /^(\d+):([0-5]\d)$/.exec(pace.trim());
  if (!match) return "--";
  const minutes = Number(match[1]) + Number(match[2]) / 60;
  if (minutes <= 0) return "--";
  return (60 / minutes).toFixed(1).replace(".", ",");
}

/** Vélo, VTT et ski de fond s'affichent en vitesse (km/h), les autres sports en allure (min/km). */
export { usesSpeed } from "./activityStats";
