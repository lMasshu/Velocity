import type { ActivityType, CoordinatePair } from '../entities/activity.js';
import type { PublicPlayer, TrackPrivacy } from '../entities/player.js';

/** Point de départ d'une sortie (seules les sorties avec tracé GPS en ont un). */
export interface ActivityStart {
  longitude: number;
  latitude: number;
  startedAt: Date;
}

/** Joueur ayant commencé au moins une sortie dans une zone donnée. */
export interface NearbyPlayer {
  player: PublicPlayer;
  /** Nombre de ses sorties commencées dans la zone. */
  activityCount: number;
}

/** Joueur suivi par certains de mes amis réciproques. */
export interface MutualFriendPlayer {
  player: PublicPlayer;
  /** Nombre de mes amis réciproques qui le suivent. */
  mutualCount: number;
  /** Pseudo de l'un d'eux (le premier par ordre alphabétique), pour l'affichage. */
  viaUsername: string;
}

/** Totaux d'un joueur sur une période, pour le classement entre amis. */
export interface PlayerPeriodStats {
  player: PublicPlayer;
  /** Distance des sorties du sport demandé (de tous les sports sans filtre). */
  distanceMeters: number;
  /** Nombre de ces sorties. */
  activityCount: number;
  /** Points de progression crédités par ces sorties. */
  progressPoints: number;
  /** Contribution aux défis collectifs (points confirmés), tous sports confondus. */
  contribution: number;
}

/** Sortie d'un ami dans le fil, sans tracé brut ni réglage de sa carte. */
export interface FriendActivity {
  id: string;
  player: PublicPlayer;
  activityType: ActivityType;
  startedAt: Date;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  /**
   * Vignette : morceaux visibles du tracé, départ et arrivée masqués (`followerThumbnail`).
   * `null` si le joueur cache sa carte, si la sortie n'a pas de tracé ou si trop peu en reste.
   */
  trace: CoordinatePair[][] | null;
}

/**
 * Sortie du fil telle que le dépôt la lit, avant masquage. Le tracé allégé (extrémités
 * conservées) n'est lu que si le joueur montre sa carte ; le réglage ne sort jamais du serveur.
 */
export interface FriendActivityRecord extends Omit<FriendActivity, 'trace'> {
  track: CoordinatePair[] | null;
  trackPrivacy: TrackPrivacy | undefined;
}

export interface SocialProfileDetails {
  following: boolean;
  followsMe: boolean;
  followerCount: number;
  followingCount: number;
  activitySummary: {
    activityCount: number;
    distanceMeters: number;
    durationSeconds: number;
  } | null;
}

/**
 * Suivis et listes de joueurs vues par un autre joueur.
 *
 * Comptes restreints : un compte banni, ou suspendu sans fin ou jusqu'à une date future
 * (voir `activeAccountRestriction`), n'apparaît dans aucune liste ni aucun compteur de ce
 * dépôt, et ne sert jamais d'intermédiaire. Le filtre s'applique avant `limit`. Rien n'est
 * supprimé : à la levée de la sanction, ou une fois `suspendedUntil` passé, le compte
 * réapparaît avec ses suivis.
 */
export interface ISocialRepository {
  /** Suit un joueur ; sans effet s'il est déjà suivi. Renvoie true si le suivi vient d'être créé. */
  follow(followerId: string, followedId: string): Promise<boolean>;
  /** Ne suit plus un joueur ; sans effet s'il n'était pas suivi. Renvoie true si un suivi a été retiré. */
  unfollow(followerId: string, followedId: string): Promise<boolean>;
  /** Relation de suivi uniquement, sans compteurs ni bilan d'activité. */
  followRelationship(playerId: string, peerId: string): Promise<Pick<SocialProfileDetails, 'following' | 'followsMe'>>;
  /**
   * Le bilan de la période est réservé aux joueurs qui suivent ce profil. Les nombres
   * d'abonnés et d'abonnements ne comptent pas les comptes restreints.
   */
  profileDetails(playerId: string, peerId: string, from: Date, to: Date): Promise<SocialProfileDetails>;
  /** Joueurs suivis visibles (sans compte restreint), par pseudo. */
  listFollowing(playerId: string): Promise<PublicPlayer[]>;
  /**
   * Joueurs inscrits visibles dont le pseudo contient `query` (casse ignorée), par pseudo ;
   * tous si `query` est vide. Les comptes restreints sont écartés avant `limit`.
   */
  searchPlayers(query: string, excludeId: string, limit: number): Promise<PublicPlayer[]>;
  /**
   * Totaux sur [from, to[ pour le joueur et ceux qu'il suit (0 pour qui n'a rien fait),
   * hors `excludeIds` et comptes restreints. Ordre quelconque. Distance, sorties et points
   * de progression comptent les sorties commencées dans la période, du seul `sport` s'il est
   * donné ; la contribution compte les points confirmés pendant la période, tous sports.
   * Un compte privé n'y figure que s'il suit le joueur en retour (voir `canSeeActivities`).
   */
  friendsStatsBetween(
    playerId: string,
    excludeIds: string[],
    from: Date,
    to: Date,
    sport?: ActivityType,
  ): Promise<PlayerPeriodStats[]>;
  /**
   * Sorties des joueurs suivis, hors `excludeIds` et comptes restreints, la plus récente
   * (date de départ) en premier. Un compte privé n'y figure que s'il suit le joueur en retour
   * (voir `canSeeActivities`). Le filtre s'applique avant `limit`.
   */
  friendsActivities(playerId: string, excludeIds: string[], limit: number): Promise<FriendActivityRecord[]>;
  /** Points de départ des sorties GPS du joueur, la plus récente en premier. */
  activityStarts(playerId: string, limit: number): Promise<ActivityStart[]>;
  /**
   * Joueurs ayant commencé une sortie à moins de `radiusMeters` du centre,
   * les plus actifs dans la zone en premier. Jamais de compte privé : sa zone de départ
   * et son nombre de sorties sont réservés à ses amis. Jamais de compte restreint.
   */
  playersActiveNear(
    center: { longitude: number; latitude: number },
    radiusMeters: number,
    excludeIds: string[],
    limit: number,
  ): Promise<NearbyPlayer[]>;
  /**
   * Joueurs qui suivent `playerId` sans être suivis en retour, hors `excludeIds` et comptes
   * restreints, le suivi le plus récent en premier.
   */
  followersNotFollowedBack(playerId: string, excludeIds: string[], limit: number): Promise<PublicPlayer[]>;
  /**
   * Joueurs suivis par mes amis réciproques (je les suis et ils me suivent), que je ne suis pas,
   * hors `excludeIds`, les plus suivis par eux en premier.
   * Révèle des liens de suivi individuels (« Suivi par Léa ») : les intermédiaires sont limités
   * à mes amis réciproques et les comptes privés sont exclus, car leurs abonnés sont réservés
   * à leurs amis. Un compte restreint n'est ni proposé, ni intermédiaire : il ne compte pas dans
   * `mutualCount` et son pseudo ne sort jamais dans `viaUsername`.
   */
  followedByMutualFriends(playerId: string, excludeIds: string[], limit: number): Promise<MutualFriendPlayer[]>;
}
