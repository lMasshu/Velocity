import { toPublicPlayer, type PublicPlayer } from '../../../core/entities/player.js';
import type {
  ActivityStart,
  FriendActivity,
  ISocialRepository,
  MutualFriendPlayer,
  NearbyPlayer,
  PlayerDistance,
  SocialProfileDetails,
} from '../../../core/ports/socialRepository.js';
import { distanceMeters } from '../../../core/services/homeZone.js';
import { canSeeActivities } from '../../../core/services/profileVisibility.js';
import type { InMemoryActivityRepository } from './inMemoryActivityRepo.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';

const byUsername = (a: PublicPlayer, b: PublicPlayer) =>
  a.username.toLowerCase().localeCompare(b.username.toLowerCase());

/** Dépôt social en mémoire (tests et développement sans PostgreSQL). */
export class InMemorySocialRepository implements ISocialRepository {
  /** follower → joueurs suivis */
  private readonly follows = new Map<string, Set<string>>();
  /** « follower→followed » → ordre de création, pour trier du suivi le plus récent au plus ancien. */
  private readonly followOrder = new Map<string, number>();
  private followSequence = 0;

  constructor(
    private readonly players: InMemoryPlayerRepository,
    private readonly activities: InMemoryActivityRepository,
  ) {}

  async follow(followerId: string, followedId: string): Promise<boolean> {
    if (followerId === followedId) return false;
    const followed = this.follows.get(followerId) ?? new Set<string>();
    const created = !followed.has(followedId);
    followed.add(followedId);
    this.follows.set(followerId, followed);
    if (created) this.followOrder.set(`${followerId}→${followedId}`, ++this.followSequence);
    return created;
  }

  async unfollow(followerId: string, followedId: string): Promise<boolean> {
    return this.follows.get(followerId)?.delete(followedId) ?? false;
  }

  /** Le joueur suit-il `followedId` ? (utilisé par les notifications en mémoire) */
  isFollowing(followerId: string, followedId: string): boolean {
    return this.follows.get(followerId)?.has(followedId) ?? false;
  }

  async profileDetails(playerId: string, peerId: string, from: Date, to: Date): Promise<SocialProfileDetails> {
    const following = this.isFollowing(playerId, peerId);
    let followerCount = 0;
    for (const followed of this.follows.values()) {
      if (followed.has(peerId)) followerCount += 1;
    }
    const activitySummary = following
      ? this.activities.all().reduce((total, activity) => {
          if (activity.playerId === peerId && activity.startedAt >= from && activity.startedAt < to) {
            total.activityCount += 1;
            total.distanceMeters += activity.distanceMeters;
            total.durationSeconds += activity.durationSeconds;
          }
          return total;
        }, { activityCount: 0, distanceMeters: 0, durationSeconds: 0 })
      : null;
    return {
      following,
      followsMe: this.isFollowing(peerId, playerId),
      followerCount,
      followingCount: this.follows.get(peerId)?.size ?? 0,
      activitySummary,
    };
  }

  async listFollowing(playerId: string): Promise<PublicPlayer[]> {
    const followed = this.follows.get(playerId) ?? new Set<string>();
    return this.players
      .all()
      .filter((p) => followed.has(p.id))
      .map(toPublicPlayer)
      .sort(byUsername);
  }

  async searchPlayers(query: string, excludeId: string, limit: number): Promise<PublicPlayer[]> {
    const wanted = query.toLowerCase();
    return this.players
      .all()
      .filter((p) => p.id !== excludeId && p.username.toLowerCase().includes(wanted))
      .map(toPublicPlayer)
      .sort(byUsername)
      .slice(0, limit);
  }

  /** Joueurs suivis dont `playerId` peut voir les sorties, hors `excludeIds`. */
  private followedWithVisibleActivities(playerId: string, excludeIds: string[]): Set<string> {
    const excluded = new Set(excludeIds);
    const followed = this.follows.get(playerId) ?? new Set<string>();
    const visible = this.players
      .all()
      .filter(
        (p) =>
          followed.has(p.id) &&
          !excluded.has(p.id) &&
          canSeeActivities(p, { following: true, followsMe: this.isFollowing(p.id, playerId) }),
      )
      .map((p) => p.id);
    return new Set(visible);
  }

  async friendsDistanceBetween(
    playerId: string,
    excludeIds: string[],
    from: Date,
    to: Date,
  ): Promise<PlayerDistance[]> {
    const members = new Set([playerId, ...this.followedWithVisibleActivities(playerId, excludeIds)]);
    const totals = new Map<string, { distanceMeters: number; activityCount: number }>();
    for (const a of this.activities.all()) {
      const t = a.startedAt.getTime();
      if (!members.has(a.playerId) || t < from.getTime() || t >= to.getTime()) continue;
      const total = totals.get(a.playerId) ?? { distanceMeters: 0, activityCount: 0 };
      total.distanceMeters += a.distanceMeters;
      total.activityCount += 1;
      totals.set(a.playerId, total);
    }
    return this.players
      .all()
      .filter((p) => members.has(p.id))
      .map((p) => ({
        player: toPublicPlayer(p),
        ...(totals.get(p.id) ?? { distanceMeters: 0, activityCount: 0 }),
      }));
  }

  async friendsActivities(playerId: string, excludeIds: string[], limit: number): Promise<FriendActivity[]> {
    const visible = this.followedWithVisibleActivities(playerId, excludeIds);
    const players = new Map(
      this.players
        .all()
        .filter((p) => visible.has(p.id))
        .map((p) => [p.id, toPublicPlayer(p)]),
    );
    return this.activities
      .all()
      .filter((a) => players.has(a.playerId))
      .sort(
        (a, b) =>
          b.startedAt.getTime() - a.startedAt.getTime() ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      )
      .slice(0, limit)
      .map((a) => ({
        id: a.id,
        player: players.get(a.playerId)!,
        activityType: a.activityType,
        startedAt: a.startedAt,
        durationSeconds: a.durationSeconds,
        distanceMeters: a.distanceMeters,
        elevationGainMeters: a.elevationGainMeters,
      }));
  }

  async activityStarts(playerId: string, limit: number): Promise<ActivityStart[]> {
    return this.activities
      .all()
      .filter((a) => a.playerId === playerId && a.coordinates.length >= 2)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
      .slice(0, limit)
      .map((a) => ({
        longitude: a.coordinates[0][0],
        latitude: a.coordinates[0][1],
        startedAt: a.startedAt,
      }));
  }

  async playersActiveNear(
    center: { longitude: number; latitude: number },
    radiusMeters: number,
    excludeIds: string[],
    limit: number,
  ): Promise<NearbyPlayer[]> {
    const excluded = new Set(excludeIds);
    const counts = new Map<string, number>();
    for (const a of this.activities.all()) {
      if (excluded.has(a.playerId) || a.coordinates.length < 2) continue;
      const [longitude, latitude] = a.coordinates[0];
      if (distanceMeters(center, { longitude, latitude }) > radiusMeters) continue;
      counts.set(a.playerId, (counts.get(a.playerId) ?? 0) + 1);
    }
    return this.players
      .all()
      // Compte privé : sa zone de départ et son nombre de sorties sont réservés à ses amis.
      .filter((p) => counts.has(p.id) && p.accountVisibility !== 'private')
      .map((p) => ({ player: toPublicPlayer(p), activityCount: counts.get(p.id)! }))
      .sort((a, b) => b.activityCount - a.activityCount || byUsername(a.player, b.player))
      .slice(0, limit);
  }

  async followersNotFollowedBack(playerId: string, excludeIds: string[], limit: number): Promise<PublicPlayer[]> {
    const excluded = new Set(excludeIds);
    const order = (followerId: string) => this.followOrder.get(`${followerId}→${playerId}`) ?? 0;
    return this.players
      .all()
      .filter(
        (p) =>
          !excluded.has(p.id) &&
          this.isFollowing(p.id, playerId) &&
          !this.isFollowing(playerId, p.id),
      )
      .sort((a, b) => order(b.id) - order(a.id))
      .slice(0, limit)
      .map(toPublicPlayer);
  }

  async followedByMutualFriends(
    playerId: string,
    excludeIds: string[],
    limit: number,
  ): Promise<MutualFriendPlayer[]> {
    const excluded = new Set(excludeIds);
    const playersById = new Map(this.players.all().map((p) => [p.id, toPublicPlayer(p)]));
    const mutualFriends = [...(this.follows.get(playerId) ?? [])]
      .filter((friendId) => this.isFollowing(friendId, playerId))
      .map((friendId) => playersById.get(friendId))
      .filter((friend): friend is PublicPlayer => friend !== undefined)
      .sort(byUsername);

    // Les amis sont parcourus par ordre alphabétique : le premier qui suit un joueur sert d'intermédiaire.
    const found = new Map<string, MutualFriendPlayer>();
    for (const friend of mutualFriends) {
      for (const followedId of this.follows.get(friend.id) ?? []) {
        const player = playersById.get(followedId);
        if (!player || followedId === playerId || excluded.has(followedId)) continue;
        // Compte privé : ses abonnés sont réservés à ses amis.
        if (player.accountVisibility === 'private') continue;
        if (this.isFollowing(playerId, followedId)) continue;
        const entry = found.get(followedId);
        if (entry) entry.mutualCount += 1;
        else found.set(followedId, { player, mutualCount: 1, viaUsername: friend.username });
      }
    }

    return [...found.values()]
      .sort((a, b) => b.mutualCount - a.mutualCount || byUsername(a.player, b.player))
      .slice(0, limit);
  }
}
