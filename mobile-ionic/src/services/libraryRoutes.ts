import type { SportType } from "./activityStats";
import { formatMetricNumber } from "./formatMetricNumber";
import { isRecordableSport } from "./workoutSport";

export type RouteDifficulty = "easy" | "medium" | "hard";

/**
 * Provenance d'un parcours : passages de joueurs (`community`), itinéraire balisé
 * importé d'OpenStreetMap (`imported`), ou sortie qu'un membre a publiée sous un nom
 * (`published`, #203), sans compteur de passages.
 */
export type LibraryRouteSource = "community" | "imported" | "published";

/** Libellé d'un parcours publié par un membre, qui n'est jamais nommé. */
export const SHARED_ROUTE_LABEL = "Partagé par un membre";

/** Longueur du nom d'un parcours publié (mêmes valeurs que l'API). */
export const ROUTE_NAME_MIN_LENGTH = 3;
export const ROUTE_NAME_MAX_LENGTH = 60;

/** Événement émis quand je publie ou retire un parcours : la liste et le détail se relisent. */
export const LIBRARY_ROUTES_CHANGED_EVENT = "stride:parcours-modifies";

export function announceLibraryRoutesChanged(): void {
  window.dispatchEvent(new Event(LIBRARY_ROUTES_CHANGED_EVENT));
}

/**
 * Parcours de la bibliothèque : publié dès que 3 personnes différentes l'ont fait.
 * Aucun joueur n'y est nommé.
 */
/** Point du tracé : [longitude, latitude]. */
export type RoutePosition = [number, number];

export interface LibraryRouteDto {
  id: string;
  activityType: SportType;
  /** Nom de l'itinéraire importé ou du parcours publié, `null` pour un parcours communautaire. */
  name: string | null;
  source: LibraryRouteSource;
  /** Vrai pour le parcours que j'ai publié ; absent d'une API antérieure à #203. */
  mine?: boolean;
  /**
   * Tracé public, en morceaux (#120). Un parcours communautaire perd le départ et
   * l'arrivée de la personne qui l'a créé : le tracé commence et finit au bord des zones
   * masquées, et un passage près de chez elle au milieu le coupe. Un itinéraire importé
   * est entier. Le champ `coordinates` de l'API ne sert qu'aux versions antérieures.
   */
  trace: RoutePosition[][];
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
  /** Distance à vol d'oiseau entre ma position et le départ visible. */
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

const position = (point: unknown): point is RoutePosition =>
  Array.isArray(point) &&
  point.length === 2 &&
  typeof point[0] === "number" &&
  typeof point[1] === "number" &&
  Math.abs(point[0]) <= 180 &&
  Math.abs(point[1]) <= 90;

/** Au moins un morceau, chacun d'au moins deux positions. */
function isTrace(value: unknown): value is RoutePosition[][] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (piece) =>
        Array.isArray(piece) && piece.length >= 2 && piece.every(position),
    )
  );
}

/** Premier et dernier points visibles du tracé, dans le sens du parcours. */
export function traceEnds(trace: RoutePosition[][]): {
  start: RoutePosition;
  end: RoutePosition;
} {
  const last = trace[trace.length - 1];
  return { start: trace[0][0], end: last[last.length - 1] };
}

export function isLibraryRoute(value: unknown): value is LibraryRouteDto {
  if (typeof value !== "object" || value === null) return false;
  const route = value as Record<string, unknown>;
  return (
    typeof route.id === "string" &&
    isRecordableSport(route.activityType) &&
    (route.name === null || typeof route.name === "string") &&
    (route.source === "community" ||
      route.source === "imported" ||
      route.source === "published") &&
    (route.mine === undefined || typeof route.mine === "boolean") &&
    isTrace(route.trace) &&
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

/** Nom de l'itinéraire importé ou publié, sinon le libellé calculé depuis la forme et la distance. */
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

/**
 * Publication d'une de mes sorties dans la bibliothèque, lue dans son détail : impossible
 * (sans tracé GPS, moins de 1 km ou natation), possible, ou faite. `shown` est faux quand
 * il reste moins de 200 m visibles avec mon réglage actuel de la carte.
 */
export type LibraryPublication =
  | { state: "unavailable" }
  | { state: "available" }
  | { state: "published"; routeId: string; name: string; shown: boolean };

export function isLibraryPublication(
  value: unknown,
): value is LibraryPublication {
  if (typeof value !== "object" || value === null || !("state" in value))
    return false;
  if (value.state === "unavailable" || value.state === "available") return true;
  return (
    value.state === "published" &&
    "routeId" in value &&
    typeof value.routeId === "string" &&
    "name" in value &&
    typeof value.name === "string" &&
    "shown" in value &&
    typeof value.shown === "boolean"
  );
}

/** Tracé de l'aperçu d'une publication : au moins un morceau visible. */
export function isPreviewTrace(value: unknown): value is RoutePosition[][] {
  return isTrace(value);
}

/** Nombre de caractères tel que l'API le compte (un émoji vaut un caractère). */
export function routeNameLength(name: string): number {
  return [...name.replace(/\s+/gu, " ").trim()].length;
}
