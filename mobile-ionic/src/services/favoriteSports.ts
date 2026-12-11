import type { SportType } from "./activityStats";
import type { PracticedSport } from "./practicedSports";
import { RECORDABLE_SPORTS } from "./workoutSport";

/** Nombre maximal de sports dans « Tes favoris ». */
export const MAX_FAVORITE_SPORTS = 3;

/**
 * Sports enregistrables par le téléphone qui correspondent au sport pratiqué du profil.
 * Un sport enchaîné donne ses disciplines enregistrables (la natation reste à la montre).
 */
const PRACTICED_TO_RECORDABLE: Record<PracticedSport, SportType[]> = {
  run: ["run"],
  trail: ["trail"],
  "ultra-trail": ["trail"],
  bike: ["bike"],
  mtb: ["mtb"],
  walk: ["walk"],
  "nordic-walking": ["walk"],
  hike: ["hike"],
  swim: [],
  triathlon: ["bike", "run"],
  duathlon: ["run", "bike"],
  biathlon: ["cross-country-ski"],
  "cross-country-ski": ["cross-country-ski"],
  orienteering: ["run"],
};

const RECORDABLE_IDS = RECORDABLE_SPORTS.map((sport) => sport.id);

/**
 * « Tes favoris » : d'abord le sport pratiqué (ses disciplines pour un sport enchaîné),
 * puis les sports enregistrés le plus souvent, jusqu'à 3 sports.
 */
export function favoriteSports(
  practiced: PracticedSport | null | undefined,
  counts: Partial<Record<SportType, number>>,
): SportType[] {
  const favorites: SportType[] = [];
  const add = (sport: SportType) => {
    if (
      favorites.length < MAX_FAVORITE_SPORTS &&
      RECORDABLE_IDS.includes(sport) &&
      !favorites.includes(sport)
    ) {
      favorites.push(sport);
    }
  };

  for (const sport of practiced ? PRACTICED_TO_RECORDABLE[practiced] : []) {
    add(sport);
  }
  // Plus fréquents d'abord ; à égalité, l'ordre de la liste des sports.
  const frequent = RECORDABLE_IDS.filter(
    (sport) => (counts[sport] ?? 0) > 0,
  ).sort(
    (a, b) =>
      (counts[b] ?? 0) - (counts[a] ?? 0) ||
      RECORDABLE_IDS.indexOf(a) - RECORDABLE_IDS.indexOf(b),
  );
  for (const sport of frequent) add(sport);
  return favorites;
}

/** Nombre de sorties par sport. */
export function countBySport(
  activities: { activityType: SportType }[],
): Partial<Record<SportType, number>> {
  const counts: Partial<Record<SportType, number>> = {};
  for (const { activityType } of activities) {
    counts[activityType] = (counts[activityType] ?? 0) + 1;
  }
  return counts;
}
