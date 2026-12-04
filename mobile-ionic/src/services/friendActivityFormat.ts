import { fitnessOutline } from "ionicons/icons";
import { formatActiveDuration, SportType, usesSpeed } from "./activityStats";
import { practicedSportDisplay } from "./practicedSports";
import { isSportType } from "./workoutSport";

const SPORT_LABELS: Record<SportType, string> = {
  run: "Course à pied",
  trail: "Trail",
  walk: "Marche",
  hike: "Randonnée",
  swim: "Natation",
  bike: "Vélo",
  mtb: "VTT",
  "cross-country-ski": "Ski de fond",
};

/** « Course à pied », « Vélo »… ; « Sortie » pour un type inconnu. */
export function sportLabel(type: string): string {
  return isSportType(type) ? SPORT_LABELS[type] : "Sortie";
}

/**
 * Nom de la sortie en milieu de phrase : « Sortie de course à pied »,
 * « Sortie de VTT » (un sigle garde ses capitales), « Sortie » pour un type inconnu.
 */
export function outingLabel(type: string): string {
  if (!isSportType(type)) return "Sortie";

  const label = SPORT_LABELS[type];
  const isAcronym = label === label.toUpperCase();
  const noun = isAcronym
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
  return `Sortie de ${noun}`;
}

/** Icône du sport, la même qu'au choix du sport ; une icône générique pour un type inconnu. */
export function sportIcon(type: string): string {
  return practicedSportDisplay(type)?.icon ?? fitnessOutline;
}

const time = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});
const dayMonth = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const dayMonthYear = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function startOfDay(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/**
 * Date et heure de départ, en heure locale :
 * « Aujourd'hui · 09:05 », « Hier · 18:00 », « lun. 16 nov. · 07:30 »,
 * ou avec l'année si elle diffère de l'année en cours.
 */
export function formatStartedAt(startedAt: string, now: Date): string {
  const date = new Date(startedAt);
  if (!Number.isFinite(date.getTime())) return "Date inconnue";

  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  const hour = time.format(date);
  if (days === 0) return `Aujourd'hui · ${hour}`;
  if (days === 1) return `Hier · ${hour}`;
  const day =
    date.getFullYear() === now.getFullYear()
      ? dayMonth.format(date)
      : dayMonthYear.format(date);
  return `${day} · ${hour}`;
}

/** Une décimale et la virgule française : « 10,0 ». */
const oneDecimal = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Entier avec les séparateurs de milliers français : « 1 250 ». */
const wholeNumber = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 0,
});

/** Mesure positive affichable : une valeur négative ou invalide compte pour zéro. */
function positiveOrZero(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/**
 * Distance en km avec une décimale : « 10,0 km ».
 * L'arrondi porte sur les centaines de mètres : 10 350 m donnent « 10,4 km ».
 */
export function formatDistanceKm(distanceMeters: number): string {
  const hectometers = Math.round(positiveOrZero(distanceMeters) / 100);
  return `${oneDecimal.format(hectometers / 10)} km`;
}

/** Dénivelé arrondi au mètre : « 120 m », « 1 250 m ». */
export function formatElevationMeters(elevationMeters: number): string {
  return `${wholeNumber.format(Math.round(positiveOrZero(elevationMeters)))} m`;
}

/**
 * Allure « 6'05" » à partir d'un nombre de secondes, arrondi à la seconde : 359,6 s
 * donnent « 6'00" », jamais « 5'60" ». Seule écriture de l'allure de l'appli, reprise
 * par les graphiques du détail d'une sortie.
 */
export function formatPace(seconds: number): string {
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return `${minutes}'${String(rest).padStart(2, "0")}"`;
}

function isPositiveMeasure(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/**
 * Vitesse moyenne pour le vélo, le VTT et le ski de fond (« 20,0 km/h »),
 * allure aux 100 m pour la natation (« 2'05"/100 m »),
 * allure au kilomètre pour les autres sports (« 6'00"/km »).
 * « – » quand la distance ou la durée est nulle ou invalide.
 */
export function formatPaceOrSpeed(
  type: string,
  distanceMeters: number,
  durationSeconds: number,
): string {
  if (!isPositiveMeasure(distanceMeters) || !isPositiveMeasure(durationSeconds))
    return "–";

  if (usesSpeed(type)) {
    const kmPerHour = distanceMeters / 1000 / (durationSeconds / 3600);
    return `${oneDecimal.format(kmPerHour)} km/h`;
  }

  if (type === "swim") {
    return `${formatPace(durationSeconds / (distanceMeters / 100))}/100 m`;
  }

  return `${formatPace(durationSeconds / (distanceMeters / 1000))}/km`;
}

/** Durée active : « 1 h 00 », « 45 min ». */
export const formatDuration = formatActiveDuration;
