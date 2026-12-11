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
 *
 * Un joueur peut aussi publier une de ses sorties sous un nom, sans attendre trois personnes
 * (#203) : masquée avec le rayon qu'il choisit en la publiant, sans minimum (#210), et aucune
 * sortie ne s'y rattache, pour que des passages fabriqués ne renseignent pas sur son départ
 * (#202). L'auteur n'est jamais nommé.
 */
import { randomUUID } from 'node:crypto';
import {
  ACTIVITY_TYPES,
  type ActivityType,
  type CoordinatePair,
} from '../entities/activity.js';
import type { TrackMaskMeters } from '../entities/player.js';
import type {
  LibraryRoute,
  NearbyLibraryRoute,
  RouteCandidate,
  RouteDifficulty,
} from '../entities/libraryRoute.js';
import type {
  ActivityPublication,
  FounderMask,
  ImportedRouteInput,
  NewLibraryRoute,
  PublicRouteTrace,
  PublicTraceRefreshResult,
  PublishRouteResult,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
  RouteSort,
} from '../ports/routeLibraryRepository.js';
import {
  LIBRARY_MIN_MASK_METERS,
  libraryMaskMeters,
  libraryRouteTrace,
  MASK_GEOMETRY_VERSION,
  maskedRouteTrace,
} from './trackPrivacy.js';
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
/** Parcours qu'un joueur peut publier (#203) : la bibliothèque ne se remplit pas d'un seul compte. */
export const ROUTE_PUBLISH_MAX_PER_PLAYER = 20;
/** Longueur du nom d'un parcours publié, en caractères. */
export const ROUTE_NAME_MIN_LENGTH = 3;
export const ROUTE_NAME_MAX_LENGTH = 60;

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
  return route.source !== 'community' || route.playerCount >= minPlayers;
}

/**
 * Tracé public d'un parcours communautaire, avec le réglage de son auteur. Auteur inconnu
 * (compte supprimé, parcours plus ancien que son suivi) : rayon minimal et graine tirée une
 * fois, le tracé calculé étant gardé.
 */
export function publicRouteTrace(coordinates: CoordinatePair[], founder: FounderMask | null): PublicRouteTrace {
  const settings = founder ?? { maskMeters: LIBRARY_MIN_MASK_METERS, seed: randomUUID() };
  return {
    pieces: libraryRouteTrace(coordinates, settings),
    maskMeters: libraryMaskMeters(settings.maskMeters),
    maskVersion: MASK_GEOMETRY_VERSION,
  };
}

/**
 * Tracé public d'un parcours publié par son auteur, avec sa graine et le rayon de publication
 * (voir `publishMaskMeters`) : 0 pour le tracé entier.
 */
export function publishedRouteTrace(
  coordinates: CoordinatePair[],
  founder: FounderMask | null,
  maskMeters: number,
): PublicRouteTrace {
  const seed = founder?.seed ?? randomUUID();
  return {
    pieces: maskedRouteTrace(coordinates, { maskMeters, seed }),
    maskMeters,
    maskVersion: MASK_GEOMETRY_VERSION,
  };
}

/**
 * Rayon d'une publication (#213) : 0 pour le tracé entier, sinon celui des parcours
 * communautaires de l'auteur, max(200 m, rayon de sa carte). Chaque rayon tire son propre
 * disque autour du départ, et deux disques retrouvés se croisent près de lui : un seul rayon
 * pour toutes ses publications et ses parcours communautaires n'en laisse qu'un.
 */
export function publishMaskMeters(entire: boolean, founder: FounderMask): number {
  return entire ? 0 : libraryMaskMeters(founder.maskMeters);
}

/**
 * Rayon envoyé par le client accepté : « Aucun » (0), ou un rayon jusqu'à celui de
 * `publishMaskMeters`, qui s'applique alors (aucun rayon : APK antérieure à #210). Une APK de
 * #210 présélectionne le rayon de la carte, 50 ou 100 m compris : la publication en cache
 * davantage. Un rayon plus grand est refusé plutôt que remplacé, qui cacherait moins que la
 * distance choisie.
 */
export function isPublishMaskAllowed(chosen: TrackMaskMeters | undefined, founder: FounderMask): boolean {
  return chosen === undefined || chosen <= publishMaskMeters(false, founder);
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
// Publication d'une sortie par son auteur (#203)
// ---------------------------------------------------------------------------

/**
 * Caractères refusés dans un nom : contrôles et marques de sens d'écriture, qui feraient lire
 * un nom à l'envers. Retours à la ligne et tabulations sont déjà devenus des espaces.
 */
/**
 * Caractères de contrôle et de format (marques de direction du texte, espaces de largeur
 * nulle, étiquettes) : un nom qui n'en contiendrait que s'afficherait vide, ou masquerait du
 * texte. Seul U+200D reste permis, qui compose les émojis (famille, métiers).
 */
const FORBIDDEN_NAME_CHARACTERS = /(?!\u200D)[\p{Cc}\p{Cf}]/u;
/** Un nom lisible : au moins une lettre ou un chiffre, pas seulement des symboles. */
const READABLE_NAME = /[\p{L}\p{N}]/u;

/**
 * Nom d'un parcours publié : espaces de début et de fin retirés et espaces intérieurs
 * réduits à un seul, de `ROUTE_NAME_MIN_LENGTH` à `ROUTE_NAME_MAX_LENGTH` caractères.
 * `null` si le nom ne convient pas.
 */
export function normalizeRouteName(raw: string): string | null {
  const name = raw.replace(/\s+/gu, ' ').trim();
  const length = [...name].length;
  if (length < ROUTE_NAME_MIN_LENGTH || length > ROUTE_NAME_MAX_LENGTH) return null;
  if (FORBIDDEN_NAME_CHARACTERS.test(name) || !READABLE_NAME.test(name)) return null;
  return name;
}

/**
 * Pas d'arrondi des mesures d'un parcours publié. À l'unité près, sa distance, son dénivelé
 * et sa durée sont ceux de la sortie que voient les abonnés de l'auteur dans leur fil : ils
 * suffiraient à reconnaître l'auteur d'un parcours anonyme (#203).
 */
export const PUBLISHED_DISTANCE_STEP_METERS = 100;
export const PUBLISHED_ELEVATION_STEP_METERS = 10;
export const PUBLISHED_DURATION_STEP_SECONDS = 300;

export interface PublishedRouteMeasures {
  distanceMeters: number;
  elevationGainMeters: number;
  durationSeconds: number;
}

/** Mesures arrondies d'un parcours publié ; une durée ne descend pas sous un pas, jamais 0. */
export function publishedRouteMeasures(
  activity: Pick<RouteActivity, 'distanceMeters' | 'elevationGainMeters' | 'durationSeconds'>,
): PublishedRouteMeasures {
  const round = (value: number, step: number) => Math.round(value / step) * step;
  return {
    distanceMeters: round(activity.distanceMeters, PUBLISHED_DISTANCE_STEP_METERS),
    elevationGainMeters: round(activity.elevationGainMeters, PUBLISHED_ELEVATION_STEP_METERS),
    durationSeconds: Math.max(
      PUBLISHED_DURATION_STEP_SECONDS,
      round(activity.durationSeconds, PUBLISHED_DURATION_STEP_SECONDS),
    ),
  };
}

/**
 * Parcours tiré d'une sortie avec la graine de son auteur et le rayon de publication ;
 * `null` s'il reste moins de 200 m visibles.
 */
export function publishedRouteDraft(
  activity: Pick<RouteActivity, 'coordinates'>,
  founder: FounderMask,
  maskMeters: number,
): NewLibraryRoute | null {
  const coordinates = simplifyTrack(activity.coordinates);
  const publicTrace = publishedRouteTrace(coordinates, founder, maskMeters);
  if (publicTrace.pieces.length === 0) return null;
  return { coordinates, isLoop: isLoop(activity.coordinates), publicTrace };
}

/** Ce que le détail d'une sortie montre à son auteur. */
export type LibraryPublication =
  | { state: 'unavailable' }
  | { state: 'available' }
  | ({ state: 'published' } & ActivityPublication);

/** Rayon refusé (voir `isPublishMaskAllowed`), avec celui qu'accepte la publication masquée. */
export interface PublishMaskChanged {
  status: 'mask-changed';
  maskMeters: number;
}

export type PublicationPreview =
  | { status: 'ready'; trace: CoordinatePair[][] }
  | { status: 'not-eligible' }
  | { status: 'already-published'; routeId: string }
  | { status: 'too-short' }
  | PublishMaskChanged;

export type PublishOutcome =
  | PublishRouteResult
  | { status: 'not-eligible' }
  | { status: 'invalid-name' }
  | PublishMaskChanged;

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

  /** Publication de la sortie, vue par son auteur dans le détail de la sortie. */
  async publicationOf(activity: RouteActivity): Promise<LibraryPublication> {
    const published = await this.repo.findPublication(activity.id);
    if (published) return { state: 'published', ...published };
    return isRouteEligible(activity) ? { state: 'available' } : { state: 'unavailable' };
  }

  /**
   * Tracé que verront les autres joueurs si l'auteur publie la sortie, en entier ou masquée
   * (voir `publishMaskMeters`), calculé par la même fonction que la publication.
   */
  async previewPublication(
    activity: RouteActivity,
    founder: FounderMask,
    maskMeters?: TrackMaskMeters,
  ): Promise<PublicationPreview> {
    if (!isRouteEligible(activity)) return { status: 'not-eligible' };
    const published = await this.repo.findPublication(activity.id);
    if (published) return { status: 'already-published', routeId: published.routeId };
    if (!isPublishMaskAllowed(maskMeters, founder)) {
      return { status: 'mask-changed', maskMeters: publishMaskMeters(false, founder) };
    }
    const draft = publishedRouteDraft(activity, founder, publishMaskMeters(maskMeters === 0, founder));
    return draft ? { status: 'ready', trace: draft.publicTrace.pieces } : { status: 'too-short' };
  }

  /**
   * Publie la sortie de son auteur sous un nom, immédiatement (#203), en entier ou masquée
   * (voir `publishMaskMeters`). `founder` est le réglage lu par la requête, pour refuser un
   * rayon d'une autre distance ; le dépôt relit celui qu'il applique sous son verrou : un
   * changement de carte entre-temps donne le rayon actuel, comme le ferait son recalcul.
   */
  async publish(
    activity: RouteActivity,
    rawName: string,
    founder: FounderMask,
    maskMeters?: TrackMaskMeters,
  ): Promise<PublishOutcome> {
    if (!isRouteEligible(activity)) return { status: 'not-eligible' };
    const name = normalizeRouteName(rawName);
    if (!name) return { status: 'invalid-name' };
    if (!isPublishMaskAllowed(maskMeters, founder)) {
      return { status: 'mask-changed', maskMeters: publishMaskMeters(false, founder) };
    }
    const entire = maskMeters === 0;
    return this.repo.publishRoute({
      activity,
      name,
      measures: publishedRouteMeasures(activity),
      maxPerPlayer: ROUTE_PUBLISH_MAX_PER_PLAYER,
      build: (current) => publishedRouteDraft(activity, current, publishMaskMeters(entire, current)),
    });
  }

  /** Retire un parcours publié par ce joueur ; faux s'il n'existe pas ou n'est pas le sien. */
  removePublishedRoute(routeId: string, playerId: string): Promise<boolean> {
    return this.repo.removePublishedRoute(routeId, playerId);
  }

  /**
   * Calcule le tracé public des parcours qui n'en ont pas (créés avant #120), qui datent
   * d'autres proportions du disque (#210) ou dont l'auteur a changé de rayon sans recalcul,
   * parcours qu'il a publiés compris (#213) : ceux du joueur `founderId` après un changement
   * de réglage, ou tous au démarrage, après avoir complété les parcours d'une API antérieure.
   * Un parcours en échec garde son tracé public précédent.
   */
  async refreshPublicTraces(founderId: string | null = null, batchSize = 100): Promise<PublicTraceRefreshResult> {
    if (founderId === null) await this.repo.completeLegacyRoutes();
    return this.repo.refreshPublicTraces({
      minMaskMeters: LIBRARY_MIN_MASK_METERS,
      maskVersion: MASK_GEOMETRY_VERSION,
      founderId,
      batchSize,
      compute: (route) =>
        route.entire
          ? publishedRouteTrace(route.coordinates, route.founder, 0)
          : publicRouteTrace(route.coordinates, route.founder),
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
