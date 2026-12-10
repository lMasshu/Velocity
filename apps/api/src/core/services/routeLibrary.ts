/**
 * Bibliothèque de parcours : chaque sortie GPS est rattachée au parcours dont elle suit
 * le tracé (même sport, départ et arrivée proches, forme semblable), sinon elle en crée
 * un. Un parcours est publié dès que 3 personnes différentes l'ont fait : une boucle
 * faite seul depuis chez soi ne devient jamais publique. Aucun nom de joueur n'est
 * exposé, comptes privés compris : seuls les passages et les personnes sont comptés.
 *
 * Le tracé d'un parcours communautaire est celui de la sortie qui l'a créé : souvent partie
 * de chez son auteur. Les joueurs n'en voient que le tracé public (#120), sans son départ ni
 * son arrivée, calculé à la création puis à chaque changement de rayon de l'auteur.
 */
import { randomUUID } from 'node:crypto';
import {
  ACTIVITY_TYPES,
  type ActivityType,
  type CoordinatePair,
} from '../entities/activity.js';
import type {
  LibraryRoute,
  NearbyLibraryRoute,
  RouteCandidate,
  RouteDifficulty,
} from '../entities/libraryRoute.js';
import type {
  FounderMask,
  ImportedRouteInput,
  PublicRouteTrace,
  PublicTraceRefreshResult,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
  RouteSort,
} from '../ports/routeLibraryRepository.js';
import { LIBRARY_MIN_MASK_METERS, libraryMaskMeters, libraryRouteTrace } from './trackPrivacy.js';
import { pointDistance, projector, segmentDistance, simplifyLine, type Point } from './trackSimplification.js';

/** Personnes différentes nécessaires pour publier un parcours. */
export const ROUTE_LIBRARY_MIN_PLAYERS = 3;
/** Sports enregistrables par le téléphone : la natation n'arrive que d'une montre. */
export const ROUTE_LIBRARY_SPORTS = ACTIVITY_TYPES.filter(
  (type): type is Exclude<ActivityType, 'swim'> => type !== 'swim',
);
export type LibrarySport = (typeof ROUTE_LIBRARY_SPORTS)[number];
/** En dessous, une sortie est un essai ou un déplacement, pas un parcours. */
export const ROUTE_MIN_DISTANCE_METERS = 1000;
/** Au-delà, deux départs (ou deux arrivées) ne sont plus au même endroit. */
export const ROUTE_ENDPOINT_TOLERANCE_METERS = 200;
/** Écart maximal entre deux tracés (distance de Hausdorff) : bruit GPS et trottoir d'en face. */
export const ROUTE_SHAPE_TOLERANCE_METERS = 100;
/** Écart de distance relatif accepté entre la sortie et le parcours. */
export const ROUTE_DISTANCE_TOLERANCE = 0.15;
/** Départ et arrivée plus proches que ça : le parcours est une boucle. */
export const ROUTE_LOOP_TOLERANCE_METERS = 200;
/** Rayons de recherche proposés, en kilomètres. */
export const ROUTE_RADIUS_KM = [2, 5, 10, 25, 50] as const;
export const ROUTE_DEFAULT_RADIUS_KM = 10;
export const ROUTE_LIST_LIMIT = 50;
/** Ordres proposés pour la liste (voir `RouteSort`). */
export const ROUTE_SORTS = ['nearest', 'shortest', 'longest', 'popular'] as const satisfies readonly RouteSort[];
export const ROUTE_DEFAULT_SORT: RouteSort = 'nearest';
/** Points gardés au plus dans le tracé d'un parcours (liste et fiche restent légères). */
export const ROUTE_MAX_POINTS = 400;
/** Points comparés au plus par tracé : au-delà, le calcul coûte sans gagner en précision. */
const COMPARED_POINTS = 500;

export function isLibrarySport(type: ActivityType): type is LibrarySport {
  return type !== 'swim';
}

// ---------------------------------------------------------------------------
// Géométrie : projection locale en mètres, suffisante à l'échelle d'un parcours.
// ---------------------------------------------------------------------------

/** Distance à vol d'oiseau entre deux points, en mètres. */
export function metersBetween(a: CoordinatePair, b: CoordinatePair): number {
  const project = projector((a[1] + b[1]) / 2);
  return pointDistance(project(a), project(b));
}

export function trackLengthMeters(coordinates: CoordinatePair[]): number {
  if (coordinates.length < 2) return 0;
  const project = projector(coordinates[0][1]);
  let total = 0;
  for (let i = 1; i < coordinates.length; i++) {
    total += pointDistance(project(coordinates[i - 1]), project(coordinates[i]));
  }
  return total;
}

/** Au plus `max` points répartis régulièrement, premier et dernier compris. */
function sample<T>(points: T[], max: number): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/** Plus grand écart entre un point de `from` et la ligne `to`. */
function directedHausdorff(from: Point[], to: Point[]): number {
  let worst = 0;
  for (const p of from) {
    let best = to.length === 1 ? pointDistance(p, to[0]) : Infinity;
    for (let i = 1; i < to.length && best > worst; i++) {
      best = Math.min(best, segmentDistance(p, to[i - 1], to[i]));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

/**
 * Distance de Hausdorff entre deux tracés, en mètres : le point de l'un le plus éloigné
 * de l'autre tracé, dans les deux sens. Insensible au sens de parcours.
 */
export function hausdorffMeters(a: CoordinatePair[], b: CoordinatePair[]): number {
  if (a.length === 0 || b.length === 0) return Infinity;
  const project = projector(a[0][1]);
  const pa = sample(a, COMPARED_POINTS).map(project);
  const pb = sample(b, COMPARED_POINTS).map(project);
  return Math.max(directedHausdorff(pa, pb), directedHausdorff(pb, pa));
}

/** Tracé allégé d'au plus `maxPoints` points (`ROUTE_MAX_POINTS` pour un parcours). */
export function simplifyTrack(coordinates: CoordinatePair[], maxPoints = ROUTE_MAX_POINTS): CoordinatePair[] {
  return simplifyLine(coordinates, maxPoints);
}

export function isLoop(coordinates: CoordinatePair[]): boolean {
  return (
    coordinates.length >= 2 &&
    metersBetween(coordinates[0], coordinates[coordinates.length - 1]) <= ROUTE_LOOP_TOLERANCE_METERS
  );
}

/**
 * Un parcours communautaire n'est publié qu'à partir de `minPlayers` personnes
 * différentes ; un itinéraire importé l'est dès son enregistrement.
 */
export function isPublishedRoute(
  route: Pick<LibraryRoute, 'playerCount' | 'source'>,
  minPlayers: number,
): boolean {
  return route.source === 'imported' || route.playerCount >= minPlayers;
}

/**
 * Tracé public d'un parcours créé par une sortie, avec le réglage de son auteur. Auteur
 * inconnu (compte supprimé, parcours plus ancien que son suivi) : rayon minimal et graine
 * tirée une fois, le tracé calculé étant gardé.
 */
export function publicRouteTrace(coordinates: CoordinatePair[], founder: FounderMask | null): PublicRouteTrace {
  const settings = founder ?? { maskMeters: LIBRARY_MIN_MASK_METERS, seed: randomUUID() };
  return {
    pieces: libraryRouteTrace(coordinates, settings),
    maskMeters: libraryMaskMeters(settings.maskMeters),
  };
}

// ---------------------------------------------------------------------------
// Rattachement d'une sortie
// ---------------------------------------------------------------------------

type RoutableActivity = Pick<RouteActivity, 'activityType' | 'distanceMeters' | 'coordinates'>;

/** Sortie GPS d'un sport enregistrable par le téléphone, assez longue pour être un parcours. */
export function isRouteEligible(activity: RoutableActivity): boolean {
  return (
    isLibrarySport(activity.activityType) &&
    activity.coordinates.length >= 10 &&
    activity.distanceMeters >= ROUTE_MIN_DISTANCE_METERS
  );
}

/**
 * Parcours suivi par la sortie parmi les candidats (même sport, départ et arrivée
 * proches) : distance comparable et tracé le plus proche, dans la tolérance.
 */
export function chooseRoute(activity: RoutableActivity, candidates: RouteCandidate[]): string | null {
  let best: { id: string; gap: number } | null = null;
  for (const candidate of candidates) {
    const distanceGap =
      Math.abs(activity.distanceMeters - candidate.distanceMeters) / Math.max(1, candidate.distanceMeters);
    if (distanceGap > ROUTE_DISTANCE_TOLERANCE) continue;
    const gap = hausdorffMeters(activity.coordinates, candidate.coordinates);
    if (gap <= ROUTE_SHAPE_TOLERANCE_METERS && (!best || gap < best.gap)) {
      best = { id: candidate.id, gap };
    }
  }
  return best?.id ?? null;
}

// ---------------------------------------------------------------------------
// Difficulté
// ---------------------------------------------------------------------------

/**
 * Effort = kilomètres + dénivelé positif converti en kilomètres (« kilomètre-effort » :
 * 100 m de montée valent 1 km à pied ; à vélo, la montée pèse moins par kilomètre).
 * Facile jusqu'à `easy`, moyen jusqu'à `medium`, difficile au-delà.
 */
const DIFFICULTY_SCALE: Record<ActivityType, { climbMetersPerKm: number; easy: number; medium: number }> = {
  walk: { climbMetersPerKm: 100, easy: 5, medium: 10 },
  hike: { climbMetersPerKm: 100, easy: 10, medium: 20 },
  run: { climbMetersPerKm: 100, easy: 8, medium: 16 },
  trail: { climbMetersPerKm: 100, easy: 12, medium: 25 },
  bike: { climbMetersPerKm: 25, easy: 35, medium: 90 },
  mtb: { climbMetersPerKm: 20, easy: 25, medium: 60 },
  'cross-country-ski': { climbMetersPerKm: 50, easy: 10, medium: 25 },
  swim: { climbMetersPerKm: Infinity, easy: 1.5, medium: 3 },
};

export function routeDifficulty(
  activityType: ActivityType,
  distanceMeters: number,
  elevationGainMeters: number,
): RouteDifficulty {
  const scale = DIFFICULTY_SCALE[activityType];
  const effort = distanceMeters / 1000 + elevationGainMeters / scale.climbMetersPerKm;
  if (effort <= scale.easy) return 'easy';
  if (effort <= scale.medium) return 'medium';
  return 'hard';
}

export type PublishedRoute = LibraryRoute & { difficulty: RouteDifficulty };
export type NearbyPublishedRoute = NearbyLibraryRoute & { difficulty: RouteDifficulty };

function withDifficulty<T extends LibraryRoute>(route: T): T & { difficulty: RouteDifficulty } {
  return {
    ...route,
    difficulty: routeDifficulty(route.activityType, route.distanceMeters, route.elevationGainMeters),
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class RouteLibraryService {
  constructor(private readonly repo: RouteLibraryRepository) {}

  /** Rattache une sortie enregistrée à son parcours (idempotent). */
  async recordActivity(activity: RouteActivity): Promise<RouteAssignment | 'ineligible'> {
    if (!isRouteEligible(activity)) return 'ineligible';
    return this.repo.assignActivity({
      activity,
      endpointToleranceMeters: ROUTE_ENDPOINT_TOLERANCE_METERS,
      choose: (candidates) => chooseRoute(activity, candidates),
      newRoute: (founder) => {
        const coordinates = simplifyTrack(activity.coordinates);
        return {
          coordinates,
          isLoop: isLoop(activity.coordinates),
          publicTrace: publicRouteTrace(coordinates, founder),
        };
      },
    });
  }

  /**
   * Enregistre un itinéraire importé (OpenStreetMap). Le tracé est allégé comme celui
   * d'un parcours communautaire ; l'idempotence tient à `importRef`.
   */
  async addImportedRoute(
    route: Omit<ImportedRouteInput, 'coordinates' | 'isLoop'> & { coordinates: CoordinatePair[] },
  ): Promise<'created' | 'exists'> {
    return this.repo.saveImportedRoute({
      ...route,
      coordinates: simplifyTrack(route.coordinates),
      isLoop: isLoop(route.coordinates),
    });
  }

  async listNearby(params: {
    origin: { longitude: number; latitude: number };
    radiusKm: number;
    sport: LibrarySport | null;
    sort?: RouteSort;
  }): Promise<NearbyPublishedRoute[]> {
    const routes = await this.repo.findNearby({
      origin: params.origin,
      radiusMeters: params.radiusKm * 1000,
      sports: params.sport ? [params.sport] : ROUTE_LIBRARY_SPORTS,
      minPlayers: ROUTE_LIBRARY_MIN_PLAYERS,
      sort: params.sort ?? ROUTE_DEFAULT_SORT,
      limit: ROUTE_LIST_LIMIT,
    });
    return routes.map(withDifficulty);
  }

  async getRoute(id: string): Promise<PublishedRoute | null> {
    const route = await this.repo.findPublished(id, ROUTE_LIBRARY_MIN_PLAYERS);
    return route ? withDifficulty(route) : null;
  }

  /**
   * Calcule le tracé public des parcours qui n'en ont pas (créés avant #120) ou dont
   * l'auteur a changé de rayon sans recalcul : ceux du joueur `founderId` après un
   * changement de réglage, ou tous au démarrage, après avoir complété les parcours d'une
   * API antérieure. Un parcours en échec garde son tracé public précédent.
   */
  async refreshPublicTraces(founderId: string | null = null, batchSize = 100): Promise<PublicTraceRefreshResult> {
    if (founderId === null) await this.repo.completeLegacyRoutes();
    return this.repo.refreshPublicTraces({
      minMaskMeters: LIBRARY_MIN_MASK_METERS,
      founderId,
      batchSize,
      compute: (route) => publicRouteTrace(route.coordinates, route.founder),
    });
  }

  /**
   * Rattache les sorties enregistrées avant la bibliothèque (ou dont le rattachement a
   * échoué), dans l'ordre chronologique. Une sortie en échec est comptée puis passée :
   * elle ne bloque pas les suivantes.
   */
  async backfill(batchSize = 100): Promise<{ processed: number; failed: number }> {
    let processed = 0;
    let failed = 0;
    let after: { startedAt: Date; id: string } | null = null;
    for (;;) {
      const batch = await this.repo.findUnassignedActivities(
        ROUTE_LIBRARY_SPORTS,
        ROUTE_MIN_DISTANCE_METERS,
        after,
        batchSize,
      );
      for (const activity of batch) {
        try {
          await this.recordActivity(activity);
          processed += 1;
        } catch {
          failed += 1;
        }
      }
      if (batch.length < batchSize) return { processed, failed };
      const last = batch[batch.length - 1];
      after = { startedAt: last.startedAt, id: last.id };
    }
  }
}
