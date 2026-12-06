import type { ActivityType, CoordinatePair } from './activity.js';

export type RouteDifficulty = 'easy' | 'medium' | 'hard';

/**
 * Provenance d'un parcours : passages de joueurs (`community`) ou itinéraire balisé
 * importé d'OpenStreetMap (`imported`), qui n'a encore été fait par personne.
 */
export type RouteSource = 'community' | 'imported';

/**
 * Parcours de la bibliothèque : un tracé que plusieurs sorties ont suivi. Aucun joueur
 * n'y est nommé ; seuls les passages et le nombre de personnes sont comptés.
 */
export interface LibraryRoute {
  id: string;
  activityType: ActivityType;
  /** Nom de l'itinéraire importé, `null` pour un parcours communautaire. */
  name: string | null;
  source: RouteSource;
  /** Tracé simplifié de la première sortie qui a créé le parcours. */
  coordinates: CoordinatePair[];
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
  /** Distance à vol d'oiseau entre la position du joueur et le départ du parcours. */
  distanceFromOriginMeters: number;
}

/** Parcours candidat au rattachement d'une sortie (même sport, départ et arrivée proches). */
export interface RouteCandidate {
  id: string;
  coordinates: CoordinatePair[];
  distanceMeters: number;
}
