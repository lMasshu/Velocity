import { activeAccountRestriction, type PublicPlayer } from '../entities/player.js';
import type { IModerationRepository } from '../ports/moderationRepository.js';
import type { INotificationRepository } from '../ports/notificationRepository.js';
import type { IPlayerRepository } from '../ports/playerRepository.js';
import type {
  ActivityStart,
  FriendActivity,
  ISocialRepository,
  PlayerDistance,
} from '../ports/socialRepository.js';
import { rankByDistance } from './distanceRanking.js';
import {
  type HomeZones,
  homeZones,
  rankSuggestions,
  type RankedSuggestion,
  ZONE_RADIUS_METERS,
} from './homeZone.js';
import { mergeSuggestions, type PlayerSuggestions } from './playerSuggestions.js';
import { followerThumbnail } from './trackPrivacy.js';

export class CannotFollowSelfError extends Error {
  constructor() {
    super('Impossible de se suivre soi-même');
    this.name = 'CannotFollowSelfError';
  }
}

export class PlayerNotFoundError extends Error {
  constructor() {
    super('Joueur introuvable');
    this.name = 'PlayerNotFoundError';
  }
}

/** Joueur vu dans la recherche : on sait si on le suit déjà. */
export interface SearchedPlayer extends PublicPlayer {
  following: boolean;
}

/** Résultats renvoyés par défaut et au maximum par la recherche. */
export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 50;
export const SUGGESTION_LIMIT = 10;
/** Sorties d'amis renvoyées par défaut et au maximum. */
export const FEED_DEFAULT_LIMIT = 20;
export const FEED_MAX_LIMIT = 50;

/** Ligne du classement de la guilde (moi + mes amis). */
export interface LeaderboardEntry extends PlayerDistance {
  /** 1 = premier ; à distance égale, même rang. */
  rank: number;
  isMe: boolean;
}
/** Sorties GPS prises en compte pour déterminer mes zones. */
const STARTS_LIMIT = 200;

/**
 * Amis, recherche, fil, classement et suggestions. Un compte restreint par la modération
 * (banni, ou suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`)
 * est introuvable pour les autres joueurs : les dépôts l'écartent de chaque liste avant la
 * limite, sans rien supprimer, pour qu'il réapparaisse tel quel à la levée de la sanction.
 */
export class SocialService {
  constructor(
    private readonly social: ISocialRepository,
    private readonly players: IPlayerRepository,
    private readonly notifications: INotificationRepository,
    /** Blocages : les joueurs bloqués dans un sens ou l'autre sont cachés l'un à l'autre. */
    private readonly moderation?: Pick<IModerationRepository, 'hiddenPlayerIds'>,
  ) {}

  private async hiddenFrom(playerId: string): Promise<Set<string>> {
    return new Set(this.moderation ? await this.moderation.hiddenPlayerIds(playerId) : []);
  }

  async follow(playerId: string, targetId: string): Promise<void> {
    if (playerId === targetId) throw new CannotFollowSelfError();
    const target = await this.players.findById(targetId);
    // Compte banni ou suspendu : introuvable, exactement comme un compte inexistant.
    if (!target || activeAccountRestriction(target)) throw new PlayerNotFoundError();
    // Bloqué dans un sens ou l'autre : le joueur est introuvable pour l'autre.
    if ((await this.hiddenFrom(playerId)).has(targetId)) throw new PlayerNotFoundError();
    // Seul un nouveau suivi prévient le joueur suivi (un double clic ne renotifie pas).
    if (await this.social.follow(playerId, targetId)) {
      await this.notifications.upsertFollow(targetId, playerId);
    }
  }

  async unfollow(playerId: string, targetId: string): Promise<void> {
    // « X te suit » n'est plus vrai : la notification disparaît.
    if (await this.social.unfollow(playerId, targetId)) {
      await this.notifications.removeFollow(targetId, playerId);
    }
  }

  async friends(playerId: string): Promise<PublicPlayer[]> {
    return this.social.listFollowing(playerId);
  }

  /** Joueurs inscrits (sauf moi), filtrés par pseudo, `limit` au plus (borné à {@link SEARCH_MAX_LIMIT}). */
  async search(
    playerId: string,
    query: string,
    limit = SEARCH_DEFAULT_LIMIT,
  ): Promise<SearchedPlayer[]> {
    const capped = Math.min(Math.max(1, Math.trunc(limit)), SEARCH_MAX_LIMIT);
    const [found, following, hidden] = await Promise.all([
      this.social.searchPlayers(query.trim(), playerId, capped),
      this.social.listFollowing(playerId),
      this.hiddenFrom(playerId),
    ]);
    const followed = new Set(following.map((p) => p.id));
    return found
      .filter((player) => !hidden.has(player.id))
      .map((player) => ({ ...player, following: followed.has(player.id) }));
  }

  /**
   * Fil des sorties de mes amis, la plus récente en premier. Les comptes privés n'y
   * figurent que s'ils me suivent en retour ; les joueurs bloqués n'y figurent jamais.
   */
  async friendsFeed(playerId: string, limit = FEED_DEFAULT_LIMIT): Promise<FriendActivity[]> {
    const capped = Math.min(Math.max(1, Math.trunc(limit)), FEED_MAX_LIMIT);
    const hidden = await this.hiddenFrom(playerId);
    const records = await this.social.friendsActivities(playerId, [...hidden], capped);
    // Le masquage se fait ici, avant tout envoi : le tracé brut et le réglage restent au serveur.
    return records.map(({ track, trackPrivacy, ...activity }) => ({
      ...activity,
      trace: track ? followerThumbnail(track, trackPrivacy) : null,
    }));
  }

  /**
   * Classement par distance sur [from, to[ entre moi et les joueurs que je suis,
   * avec les mêmes exclusions que le fil.
   */
  async leaderboard(playerId: string, from: Date, to: Date): Promise<LeaderboardEntry[]> {
    const hidden = await this.hiddenFrom(playerId);
    const rows = await this.social.friendsDistanceBetween(playerId, [...hidden], from, to);
    return rankByDistance(rows).map((row) => ({ ...row, isMe: row.player.id === playerId }));
  }

  /**
   * Jusqu'à 10 joueurs, par ordre de priorité : ceux qui me suivent sans que je les suive,
   * ceux qui courent dans mes zones (ville principale, puis ville de ma dernière sortie),
   * puis ceux que suivent mes amis réciproques. Ni moi, ni les joueurs déjà suivis ou bloqués.
   */
  async suggestions(playerId: string): Promise<PlayerSuggestions> {
    const [starts, following, hidden] = await Promise.all([
      this.social.activityStarts(playerId, STARTS_LIMIT),
      this.social.listFollowing(playerId),
      this.hiddenFrom(playerId),
    ]);
    const excluded = [playerId, ...following.map((p) => p.id), ...hidden];
    const zones = homeZones(starts.map(roundStart));

    const [followers, nearby, viaFriends] = await Promise.all([
      this.social.followersNotFollowedBack(playerId, excluded, SUGGESTION_LIMIT),
      zones ? this.nearbySuggestions(zones, excluded) : Promise.resolve([]),
      this.social.followedByMutualFriends(playerId, excluded, SUGGESTION_LIMIT),
    ]);

    return {
      hasGpsActivity: zones !== null,
      suggestions: mergeSuggestions(
        [
          followers.map((player) => ({ player, reason: 'follows-you' as const })),
          nearby,
          viaFriends.map((entry) => ({ ...entry, reason: 'mutual-friends' as const })),
        ],
        SUGGESTION_LIMIT,
      ),
    };
  }

  private async nearbySuggestions(zones: HomeZones, excluded: string[]): Promise<RankedSuggestion[]> {
    const [main, last] = await Promise.all([
      this.social.playersActiveNear(zones.main, ZONE_RADIUS_METERS, excluded, SUGGESTION_LIMIT),
      zones.last
        ? this.social.playersActiveNear(zones.last, ZONE_RADIUS_METERS, excluded, SUGGESTION_LIMIT)
        : Promise.resolve([]),
    ]);
    return rankSuggestions(main, last, SUGGESTION_LIMIT);
  }
}

/** Arrondit un départ à environ 1 km : les zones ne révèlent pas l'adresse exacte. */
function roundStart(start: ActivityStart): ActivityStart {
  return {
    ...start,
    latitude: Math.round(start.latitude * 100) / 100,
    longitude: Math.round(start.longitude * 100) / 100,
  };
}
