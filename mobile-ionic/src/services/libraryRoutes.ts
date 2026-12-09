import type { SportType } from "./activityStats";
import { formatMetricNumber } from "./formatMetricNumber";
import { isRecordableSport } from "./workoutSport";

export type RouteDifficulty = "easy" | "medium" | "hard";

/**
 * Provenance d'un parcours : passages de joueurs (`community`) ou itinéraire balisé
 * importé d'OpenStreetMap (`imported`), qui n'a encore été fait par personne.
 */
export type LibraryRouteSource = "community" | "imported";

/**
 * Parcours de la bibliothèque : publié dès que 3 personnes différentes l'ont fait.
 * Aucun joueur n'y est nommé.
 */
export interface LibraryRouteDto {
  id: string;
  activityType: SportType;
  /** Nom de l'itinéraire importé, `null` pour un parcours communautaire. */
  name: string | null;
  source: LibraryRouteSource;
  /** Tracé simplifié [longitude, latitude]. */
  coordinates: [number, number][];
  /** Médianes des sorties qui ont suivi le parcours. */
  distanceMeters: number;
  elevationGainMeters: number;
  medianDurationSeconds: number;
  isLoop: boolean;
  playerCount: number;
  completionCount: number;
  difficulty: RouteDifficulty;
}

export interface NearbyLibraryRouteDto extends LibraryRouteDto {
  /** Distance à vol d'oiseau entre ma position et le départ. */
  distanceFromOriginMeters: number;
}

/** Rayons proposés, en kilomètres (mêmes valeurs que l'API). */
export const ROUTE_RADIUS_KM = [2, 5, 10, 25, 50] as const;
export type RouteRadiusKm = (typeof ROUTE_RADIUS_KM)[number];
export const DEFAULT_ROUTE_RADIUS_KM: RouteRadiusKm = 10;

export function isRouteRadius(value: number): value is RouteRadiusKm {
  return (ROUTE_RADIUS_KM as readonly number[]).includes(value);
}

/** Ordres de la liste (mêmes valeurs que l'API), appliqués par le serveur avant la limite. */
export const ROUTE_SORTS = [
  { id: "nearest", label: "Plus proches" },
  { id: "shortest", label: "Plus courts" },
  { id: "longest", label: "Plus longs" },
  { id: "popular", label: "Plus fréquentés" },
] as const;
export type RouteSort = (typeof ROUTE_SORTS)[number]["id"];
export const DEFAULT_ROUTE_SORT: RouteSort = "nearest";

export function isRouteSort(value: unknown): value is RouteSort {
  return ROUTE_SORTS.some((option) => option.id === value);
}

/** Nombre maximal de parcours renvoyés (`ROUTE_LIST_LIMIT` de l'API). */
export const ROUTE_LIST_LIMIT = 50;

/** « 1 parcours », « 12 parcours » ; à la limite, il peut en exister davantage. */
export function routeCountLabel(count: number): string {
  return count >= ROUTE_LIST_LIMIT
    ? `${ROUTE_LIST_LIMIT} premiers parcours`
    : `${count} parcours`;
}

export const DIFFICULTY_LABELS: Record<RouteDifficulty, string> = {
  easy: "Facile",
  medium: "Moyen",
  hard: "Difficile",
};

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const position = (point: unknown): boolean =>
  Array.isArray(point) &&
  point.length === 2 &&
  typeof point[0] === "number" &&
  typeof point[1] === "number" &&
  Math.abs(point[0]) <= 180 &&
  Math.abs(point[1]) <= 90;

export function isLibraryRoute(value: unknown): value is LibraryRouteDto {
  if (typeof value !== "object" || value === null) return false;
  const route = value as Record<string, unknown>;
  return (
    typeof route.id === "string" &&
    isRecordableSport(route.activityType) &&
    (route.name === null || typeof route.name === "string") &&
    (route.source === "community" || route.source === "imported") &&
    Array.isArray(route.coordinates) &&
    route.coordinates.length >= 2 &&
    route.coordinates.every(position) &&
    count(route.distanceMeters) &&
    count(route.elevationGainMeters) &&
    count(route.medianDurationSeconds) &&
    typeof route.isLoop === "boolean" &&
    count(route.playerCount) &&
    count(route.completionCount) &&
    (route.difficulty === "easy" ||
      route.difficulty === "medium" ||
      route.difficulty === "hard")
  );
}

export function isNearbyLibraryRoute(
  value: unknown,
): value is NearbyLibraryRouteDto {
  return (
    isLibraryRoute(value) &&
    count(
      (value as unknown as Record<string, unknown>).distanceFromOriginMeters,
    )
  );
}

/** « 5,2 km », « 12 km ». */
export function formatKm(meters: number): string {
  const km = meters / 1000;
  return `${formatMetricNumber(km, { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}

/** « Boucle de 5,2 km », « Parcours de 12 km ». */
export function routeTitle(
  route: Pick<LibraryRouteDto, "isLoop" | "distanceMeters">,
): string {
  return `${route.isLoop ? "Boucle" : "Parcours"} de ${formatKm(route.distanceMeters)}`;
}

/** Nom de l'itinéraire importé, sinon le libellé calculé depuis la forme et la distance. */
export function routeDisplayTitle(
  route: Pick<LibraryRouteDto, "name" | "isLoop" | "distanceMeters">,
): string {
  return route.name?.trim() || routeTitle(route);
}

/** « 1 personne », « 12 personnes ». */
export function peopleLabel(playerCount: number): string {
  return `${formatMetricNumber(playerCount)} ${playerCount > 1 ? "personnes" : "personne"}`;
}

/** Distance au départ : « à 350 m », « à 4,2 km ». */
export function distanceFromMeLabel(meters: number): string {
  return meters < 1000
    ? `à ${formatMetricNumber(Math.round(meters / 10) * 10)} m`
    : `à ${formatKm(meters)}`;
}
