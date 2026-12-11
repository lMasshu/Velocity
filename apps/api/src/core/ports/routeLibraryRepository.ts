import type { Activity, ActivityType, CoordinatePair } from '../entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute, RouteCandidate } from '../entities/libraryRoute.js';
import type { TrackPrivacy } from '../entities/player.js';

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

/** Rayon et graine de l'auteur d'un parcours : le joueur de la sortie qui l'a créé. */
export type FounderMask = Pick<TrackPrivacy, 'maskMeters' | 'seed'>;

/** Tracé public d'un parcours créé par une sortie (voir `maskedRouteTrace`). */
export interface PublicRouteTrace {
  /** Morceaux visibles ; vide quand le parcours n'est pas montré. */
  pieces: CoordinatePair[][];
  /**
   * Rayon masqué appliqué, en mètres. Comparé au réglage de l'auteur pour recalculer le
   * parcours, publié masqué compris (#213) ; 0 pour un parcours publié en entier.
   */
  maskMeters: number;
  /** Proportions du disque (`MASK_GEOMETRY_VERSION`) : une autre version fait recalculer le tracé. */
  maskVersion: number;
}

/** Parcours créé quand aucune sortie précédente ne suit le même tracé. */
export interface NewLibraryRoute {
  /** Tracé exact, allégé : sert à reconnaître les sorties suivantes. */
  coordinates: CoordinatePair[];
  isLoop: boolean;
  publicTrace: PublicRouteTrace;
}

/**
 * Publication par son auteur d'une de ses sorties (#203). Le dépôt la sérialise avec les
 * rattachements et le recalcul des tracés publics : le réglage de l'auteur est lu sous le
 * même verrou, comme pour un parcours communautaire.
 */
export interface PublishRouteInput {
  /** Sortie de l'auteur : `activity.playerId` publie le parcours. */
  activity: RouteActivity;
  name: string;
  /** Distance, dénivelé et durée à enregistrer, arrondis : jamais ceux de la sortie à l'unité. */
  measures: { distanceMeters: number; elevationGainMeters: number; durationSeconds: number };
  /** Parcours publiés au plus par joueur. */
  maxPerPlayer: number;
  /**
   * Parcours tiré de la sortie avec la graine de l'auteur, lue sous le verrou ; `null` si trop
   * peu reste visible. Le rayon appliqué (`publicTrace.maskMeters`) est enregistré : 0 pour un
   * tracé publié en entier, sinon celui des parcours communautaires de l'auteur, que le
   * recalcul suit quand il change le réglage de sa carte (#213).
   */
  build: (founder: FounderMask) => NewLibraryRoute | null;
}

export type PublishRouteResult =
  | { status: 'published'; routeId: string }
  | { status: 'already-published'; routeId: string }
  | { status: 'limit-reached' }
  | { status: 'too-short' }
  | { status: 'author-not-found' };

/** Parcours publié à partir d'une sortie, vu par son auteur. */
export interface ActivityPublication {
  routeId: string;
  name: string;
  /** Faux quand il reste moins de 200 m visibles avec son rayon de publication. */
  shown: boolean;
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
  /**
   * Parcours créé par la sortie, avec le réglage actuel de son joueur, qui en devient
   * l'auteur (`null` si son compte est introuvable).
   */
  newRoute: (founder: FounderMask | null) => NewLibraryRoute;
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

/** Parcours dont le tracé public est à recalculer. */
export interface StalePublicTrace {
  id: string;
  /** Tracé exact, allégé. */
  coordinates: CoordinatePair[];
  /** Réglage actuel de l'auteur, `null` s'il est inconnu (compte supprimé, parcours ancien). */
  founder: FounderMask | null;
  /**
   * Parcours publié en entier par son auteur (« Aucun ») : son tracé reste sans masque. Tout
   * autre parcours, publié ou communautaire, est masqué selon la carte de son auteur, 200 m au
   * moins : un seul disque autour de son départ (#213).
   */
  entire: boolean;
}

/**
 * Recalcul des tracés publics périmés : manquants (créés avant #120), calculés avec d'autres
 * proportions du disque (version autre que `maskVersion`, #210) ou d'un rayon appliqué autre
 * que max(`minMaskMeters`, rayon actuel de l'auteur), 0 pour un parcours publié en entier
 * (#213). Un auteur inconnu ne rend jamais périmé le rayon d'un tracé déjà calculé.
 */
export interface PublicTraceRefresh {
  minMaskMeters: number;
  /** Version actuelle des proportions du disque (`MASK_GEOMETRY_VERSION`). */
  maskVersion: number;
  /** Seulement les parcours créés par ce joueur ; `null` pour tous. */
  founderId: string | null;
  /** Tracé public d'un parcours ; une exception le compte en échec sans arrêter les autres. */
  compute: (route: StalePublicTrace) => PublicRouteTrace;
  batchSize: number;
}

export interface PublicTraceRefreshResult {
  refreshed: number;
  /** Parcours dont le calcul a échoué : ils gardent leur tracé public précédent. */
  failures: { routeId: string; error: unknown }[];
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
  /**
   * Publie la sortie sous un nom (#203), sauf si elle l'est déjà, si son auteur a atteint
   * `maxPerPlayer` parcours publiés ou si trop peu de tracé reste visible.
   */
  publishRoute(input: PublishRouteInput): Promise<PublishRouteResult>;
  /** Parcours publié à partir de cette sortie, sinon `null`. */
  findPublication(activityId: string): Promise<ActivityPublication | null>;
  /** Retire un parcours publié par ce joueur ; faux s'il n'existe pas ou n'est pas le sien. */
  removePublishedRoute(routeId: string, publisherId: string): Promise<boolean>;
  /**
   * Parcours publiés et montrés (tracé public non vide) dont le départ visible est dans le
   * rayon, dans l'ordre `query.sort`. Un parcours publié par un compte sanctionné est caché.
   */
  findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]>;
  /**
   * Parcours publié (au moins `minPlayers` personnes, importé ou publié par son auteur) et
   * montré, sinon `null`.
   */
  findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null>;
  /**
   * Recalcule les tracés publics périmés par lots, chacun dans une transaction sous le verrou
   * des rattachements : un parcours créé pendant un changement de rayon de son auteur est
   * vu par le recalcul qui suit ce changement, et deux recalculs ne s'entrelacent pas (le
   * dernier lit le dernier rayon enregistré).
   */
  refreshPublicTraces(input: PublicTraceRefresh): Promise<PublicTraceRefreshResult>;
  /**
   * Complète les parcours enregistrés par une API antérieure à #120, avant la migration 039
   * ou pendant le déploiement : auteur retrouvé par le premier rattachement, qui partage la
   * transaction de création, et tracé public entier des itinéraires importés. Sans effet
   * sur les autres.
   */
  completeLegacyRoutes(): Promise<void>;
  /** Sorties avec tracé jamais rattachées, dans l'ordre chronologique après le curseur. */
  findUnassignedActivities(
    sports: readonly ActivityType[],
    minDistanceMeters: number,
    after: PendingActivityCursor | null,
    limit: number,
  ): Promise<RouteActivity[]>;
}
