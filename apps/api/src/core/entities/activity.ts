import type { ActivityRecording } from './activityRecording.js';
/**
 * Sports d'une sortie. Même liste que la contrainte `activities_activity_type_check`
 * (init.sql, migrations 009, 015 et 016) et que les sports des équipes et des duels
 * (`team_weekly_sports.activity_type` et `duels.sport` : init.sql et migration 030),
 * à garder identiques.
 */
export const ACTIVITY_TYPES = [
  'walk',
  'run',
  'trail',
  'bike',
  'mtb',
  'hike',
  'swim',
  'cross-country-ski',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/**
 * Vitesse moyenne maximale plausible par sport (anti-triche). Le VTT suit le vélo ;
 * le ski de fond va plus vite qu'un coureur en descente.
 */
export const MAX_SPEED_KMH: Record<ActivityType, number> = {
  walk: 35,
  run: 35,
  trail: 35,
  hike: 35,
  swim: 35,
  bike: 90,
  mtb: 90,
  'cross-country-ski': 60,
};

export interface GeoPoint {
  longitude: number;
  latitude: number;
}

export type CoordinatePair = [longitude: number, latitude: number];

/** Magasin santé d'où une activité enregistrée par une montre a été importée. */
export type ExternalActivitySource = 'health-connect' | 'apple-health';

/** Référence d'une activité importée, unique par joueur (sert au dédoublonnage). */
export interface ExternalActivityRef {
  source: ExternalActivitySource;
  /** Identifiant de la séance dans le magasin santé (metadata ID / UUID HealthKit). */
  id: string;
  /** Montre ou appli d'origine si connue (ex. « Garmin Forerunner 255 »), pour l'affichage. */
  deviceName?: string;
}

export interface Activity {
  id: string;
  playerId: string;
  activityType: ActivityType;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  coordinates: CoordinatePair[];
  recording?: ActivityRecording;
  /** Présent si l'activité a été importée depuis une montre. */
  external?: ExternalActivityRef;
  /** XP créditée au joueur pour cette sortie (fixée à l'enregistrement). */
  xpEarned?: number;
  /**
   * Rayon (m) à masquer autour du départ et de l'arrivée sur la carte vue par les amis ;
   * 0 = rien de masqué. Choisi par le propriétaire, 200 m à la création. Pas encore appliqué :
   * les amis ne reçoivent aucune position (#120).
   */
  privacyRadiusMeters: number;
  createdAt: Date;
}

/** Activité sans tracé ni enregistrement brut : assez léger pour les statistiques d'une année. */
export type ActivitySummary = Omit<Activity, 'coordinates' | 'recording'>;

/**
 * Sortie d'une liste : le tracé sert aux vignettes, mais l'enregistrement brut (un point
 * par seconde, souvent plusieurs centaines de Ko) n'est lu qu'au détail d'une sortie.
 */
export type ActivityListItem = Omit<Activity, 'recording'>;

export interface CreateActivityInput {
  clientActivityId?: string;
  playerId: string;
  activityType: ActivityType;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters?: number;
  coordinates: CoordinatePair[];
  recording?: ActivityRecording;
  external?: ExternalActivityRef;
}
