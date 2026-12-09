import type { Activity, ActivityType, CoordinatePair } from '../entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute, RouteCandidate } from '../entities/libraryRoute.js';

/** Ce que la bibliothèque lit d'une sortie. */
export type RouteActivity = Pick<
  Activity,
  | 'id'
  | 'playerId'
  | 'activityType'
  | 'startedAt'
  | 'coordinates'
  | 'distanceMeters'
  | 'elevationGainMeters'
  | 'durationSeconds'
>;

/** Parcours créé quand aucune sortie précédente ne suit le même tracé. */
export interface NewLibraryRoute {
  coordinates: CoordinatePair[];
  isLoop: boolean;
}

/** Itinéraire balisé importé d'OpenStreetMap, sans aucun passage de joueur. */
export interface ImportedRouteInput {
  /** Référence stable de la source (`osm:relation/123`), clé d'idempotence. */
  importRef: string;
  name: string;
  activityType: ActivityType;
  coordinates: CoordinatePair[];
  distanceMeters: number;
  elevationGainMeters: number;
  isLoop: boolean;
}

export interface AssignActivityInput {
  activity: RouteActivity;
  /** Départ et arrivée des candidats à moins de cette distance de ceux de la sortie. */
  endpointToleranceMeters: number;
  /** Parcours suivi par la sortie parmi les candidats, ou `null` pour en créer un. */
  choose: (candidates: RouteCandidate[]) => string | null;
  newRoute: () => NewLibraryRoute;
}

export type RouteAssignment = 'joined' | 'created' | 'already-assigned';

/**
 * Ordre de la liste, appliqué avant la limite : départ le plus proche, parcours le plus
 * court ou le plus long, ou le plus fréquenté (personnes, puis passages). À égalité, le
 * départ le plus proche passe en premier.
 */
export type RouteSort = 'nearest' | 'shortest' | 'longest' | 'popular';

export interface NearbyRoutesQuery {
  origin: { longitude: number; latitude: number };
  radiusMeters: number;
  sports: readonly ActivityType[];
  minPlayers: number;
  sort: RouteSort;
  limit: number;
}

/** Position dans le rattrapage des sorties enregistrées avant la bibliothèque. */
export interface PendingActivityCursor {
  startedAt: Date;
  id: string;
}

export interface RouteLibraryRepository {
  /**
   * Rattache la sortie à un parcours, ou en crée un. Les rattachements sont sérialisés
   * pour que deux sorties simultanées sur un nouveau tracé ne créent pas deux parcours.
   */
  assignActivity(input: AssignActivityInput): Promise<RouteAssignment>;
  /**
   * Enregistre un itinéraire importé, publié sans passage. Une même référence
   * d'import n'est enregistrée qu'une fois.
   */
  saveImportedRoute(input: ImportedRouteInput): Promise<'created' | 'exists'>;
  /** Parcours publiés dont le départ est dans le rayon, dans l'ordre `query.sort`. */
  findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]>;
  /** Parcours publié (au moins `minPlayers` personnes), sinon `null`. */
  findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null>;
  /** Sorties avec tracé jamais rattachées, dans l'ordre chronologique après le curseur. */
  findUnassignedActivities(
    sports: readonly ActivityType[],
    minDistanceMeters: number,
    after: PendingActivityCursor | null,
    limit: number,
  ): Promise<RouteActivity[]>;
}
