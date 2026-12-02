/**
 * Sport pratiqué affiché sur le profil (même liste que l'API, PRACTICED_SPORTS).
 * Plus large que les sports enregistrables : il décrit le joueur.
 */
export const PRACTICED_SPORTS = [
  { id: "run", label: "Course" },
  { id: "trail", label: "Trail" },
  { id: "ultra-trail", label: "Ultra-trail" },
  { id: "bike", label: "Vélo" },
  { id: "mtb", label: "VTT" },
  { id: "walk", label: "Marche" },
  { id: "nordic-walking", label: "Marche nordique" },
  { id: "hike", label: "Randonnée" },
  { id: "swim", label: "Natation" },
  { id: "triathlon", label: "Triathlon" },
  { id: "duathlon", label: "Duathlon" },
  { id: "biathlon", label: "Biathlon" },
  { id: "cross-country-ski", label: "Ski de fond" },
  { id: "orienteering", label: "Course d'orientation" },
] as const;

export type PracticedSport = (typeof PRACTICED_SPORTS)[number]["id"];

export function isPracticedSport(value: unknown): value is PracticedSport {
  return PRACTICED_SPORTS.some((sport) => sport.id === value);
}

/** « Trail », « Ski de fond »… ; `null` pour un sport absent ou inconnu. */
export function practicedSportLabel(
  value: string | null | undefined,
): string | null {
  return PRACTICED_SPORTS.find((sport) => sport.id === value)?.label ?? null;
}
