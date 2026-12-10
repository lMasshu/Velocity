import type { ActivityType, CoordinatePair } from './activity.js';

export type RouteDifficulty = 'easy' | 'medium' | 'hard';

/**
 * Provenance d'un parcours : passages de joueurs (`community`), itinéraire balisé
 * importé d'OpenStreetMap (`imported`), ou sortie publiée par son auteur sous un nom
 * (`published`, #203), à laquelle aucune sortie ne se rattache.
 */
export type RouteSource = 'community' | 'imported' | 'published';

/**
 * Parcours de la bibliothèque : un tracé que plusieurs sorties ont suivi. Aucun joueur
 * n'y est nommé ; seuls les passages et le nombre de personnes sont comptés.
 */
export interface LibraryRoute {
  id: string;
  activityType: ActivityType;
  /** Nom de l'itinéraire importé ou du parcours publié, `null` pour un parcours communautaire. */
  name: string | null;
  source: RouteSource;
  /**
   * Joueur qui a publié le parcours (`published`), sinon `null`. Jamais renvoyé : il ne
   * sert qu'à reconnaître l'auteur (`mine`, retrait).
   */
  publisherId: string | null;
  /**
   * Tracé public (#120) : morceaux visibles, [longitude, latitude]. Pour un parcours
   * communautaire, le départ et l'arrivée de la sortie qui l'a créé en sont retirés
   * (`libraryRouteTrace`) ; un itinéraire importé est entier. Le tracé exact ne quitte
   * jamais le dépôt : il ne sert qu'à reconnaître les sorties qui suivent le parcours.
   */
  trace: CoordinatePair[][];
  /** Médianes des sorties rattachées au parcours. */
  distanceMeters: number;
  elevationGainMeters: number;
  medianDurationSeconds: number;
  isLoop: boolean;
  /** Joueurs différents qui ont fait le parcours. */
  playerCount: number;
  /** Sorties rattachées au parcours, plusieurs passages d'un même joueur compris. */
  completionCount: number;
}

export interface NearbyLibraryRoute extends LibraryRoute {
  /** Distance à vol d'oiseau entre la position du joueur et le départ visible du parcours. */
  distanceFromOriginMeters: number;
}

/**
 * Parcours candidat au rattachement d'une sortie (même sport, départ et arrivée proches),
 * avec son tracé exact : jamais renvoyé à un client.
 */
export interface RouteCandidate {
  id: string;
  coordinates: CoordinatePair[];
  distanceMeters: number;
}
