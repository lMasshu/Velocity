import type { ActivityType } from '../entities/activity.js';
import type { PublicPlayer } from '../entities/player.js';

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

/** Distance cumulée d'un joueur sur une période. */
export interface PlayerDistance {
  player: PublicPlayer;
  distanceMeters: number;
  activityCount: number;
}

/** Sortie d'un ami, sans tracé GPS (donnée personnelle réservée à son propriétaire). */
export interface FriendActivity {
  id: string;
  player: PublicPlayer;
  activityType: ActivityType;
  startedAt: Date;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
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

export interface ISocialRepository {
  /** Suit un joueur ; sans effet s'il est déjà suivi. Renvoie true si le suivi vient d'être créé. */
  follow(followerId: string, followedId: string): Promise<boolean>;
  /** Ne suit plus un joueur ; sans effet s'il n'était pas suivi. Renvoie true si un suivi a été retiré. */
  unfollow(followerId: string, followedId: string): Promise<boolean>;
  /** Le bilan de la période est réservé aux joueurs qui suivent ce profil. */
  profileDetails(playerId: string, peerId: string, from: Date, to: Date): Promise<SocialProfileDetails>;
  /** Joueurs suivis, par pseudo. */
  listFollowing(playerId: string): Promise<PublicPlayer[]>;
  /** Joueurs inscrits dont le pseudo contient `query` (casse ignorée), par pseudo ; tous si `query` est vide. */
  searchPlayers(query: string, excludeId: string, limit: number): Promise<PublicPlayer[]>;
  /**
   * Distance des sorties commencées dans [from, to[ pour le joueur et ceux qu'il suit
   * (0 pour qui n'a pas couru), hors `excludeIds`. Ordre quelconque.
   * Un compte privé n'y figure que s'il suit le joueur en retour (voir `canSeeActivities`).
   */
  friendsDistanceBetween(
    playerId: string,
    excludeIds: string[],
    from: Date,
    to: Date,
  ): Promise<PlayerDistance[]>;
  /**
   * Sorties des joueurs suivis, hors `excludeIds`, la plus récente (date de départ) en premier.
   * Un compte privé n'y figure que s'il suit le joueur en retour (voir `canSeeActivities`).
   * Le filtre s'applique avant `limit`.
   */
  friendsActivities(playerId: string, excludeIds: string[], limit: number): Promise<FriendActivity[]>;
  /** Points de départ des sorties GPS du joueur, la plus récente en premier. */
  activityStarts(playerId: string, limit: number): Promise<ActivityStart[]>;
  /**
   * Joueurs ayant commencé une sortie à moins de `radiusMeters` du centre,
   * les plus actifs dans la zone en premier. Jamais de compte privé : sa zone de départ
   * et son nombre de sorties sont réservés à ses amis.
   */
  playersActiveNear(
    center: { longitude: number; latitude: number },
    radiusMeters: number,
    excludeIds: string[],
    limit: number,
  ): Promise<NearbyPlayer[]>;
  /**
   * Joueurs qui suivent `playerId` sans être suivis en retour, hors `excludeIds`,
   * le suivi le plus récent en premier.
   */
  followersNotFollowedBack(playerId: string, excludeIds: string[], limit: number): Promise<PublicPlayer[]>;
  /**
   * Joueurs suivis par mes amis réciproques (je les suis et ils me suivent), que je ne suis pas,
   * hors `excludeIds`, les plus suivis par eux en premier.
   * Révèle des liens de suivi individuels (« Suivi par Léa ») : les intermédiaires sont limités
   * à mes amis réciproques et les comptes privés sont exclus, car leurs abonnés sont réservés
   * à leurs amis.
   */
  followedByMutualFriends(playerId: string, excludeIds: string[], limit: number): Promise<MutualFriendPlayer[]>;
}
