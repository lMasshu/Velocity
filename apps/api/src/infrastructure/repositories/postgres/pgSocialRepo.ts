import type { Pool } from 'pg';
import type { ActivityType } from '../../../core/entities/activity.js';
import {
  avatarPath,
  type AccountVisibility,
  type PracticedSport,
  type PublicPlayer,
  type TrackMaskMeters,
  type TrackVisibility,
} from '../../../core/entities/player.js';
import type {
  ActivityStart,
  FriendActivity,
  FriendActivityRecord,
  ISocialRepository,
  MutualFriendPlayer,
  NearbyPlayer,
  PlayerPeriodStats,
  SocialProfileDetails,
} from '../../../core/ports/socialRepository.js';
import { restrictedAccountSql, visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';
import { parseTrack } from './pgActivityRepo.js';

export interface PublicPlayerRow {
  id: string;
  username: string;
  level: number;
  experience: number;
  created_at: Date;
  avatar_updated_at: Date | null;
  practiced_sport: PracticedSport | null;
  account_visibility: AccountVisibility;
  equipped_frame: string | null;
}

/** Champs publics d'un joueur, communs à toutes les listes (le sport pratiqué est visible de tous). */
export const PUBLIC_COLUMNS =
  'p.id, p.username, p.level, p.experience, p.created_at, p.avatar_updated_at, p.practiced_sport, p.account_visibility, p.equipped_frame';

export function toPublicPlayer(row: PublicPlayerRow): PublicPlayer {
  return {
    id: row.id,
    username: row.username,
    level: row.level,
    experience: row.experience,
    createdAt: row.created_at,
    avatarUrl: avatarPath(row.id, row.avatar_updated_at),
    practicedSport: row.practiced_sport,
    accountVisibility: row.account_visibility,
    equippedFrame: row.equipped_frame,
  };
}

/**
 * Condition SQL : le joueur suivi (ligne `follow` de `follows`, profil `player`) montre ses
 * sorties à son abonné, sauf compte privé qui ne le suit pas en retour.
 * Même règle que `canSeeActivities` (core/services/profileVisibility.ts).
 */
function visibleActivitiesOfFollowed(follow: string, player: string): string {
  return `(${player}.account_visibility <> 'private'
           OR EXISTS (SELECT 1 FROM follows back
                       WHERE back.follower_id = ${follow}.followed_id
                         AND back.followed_id = ${follow}.follower_id))`;
}

/** Échappe les jokers de LIKE : « 50% » cherche littéralement « 50% ». */
function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Un degré de latitude ≈ 111 km : marge du pré-filtre par boîte englobante (index GiST). */
const METERS_PER_DEGREE = 111_000;

export class PgSocialRepository implements ISocialRepository {
  constructor(private readonly pool: Pool) {}

  async follow(followerId: string, followedId: string): Promise<boolean> {
    if (!isUuid(followerId) || !isUuid(followedId)) return false;
    const { rowCount } = await this.pool.query(
      `INSERT INTO follows (follower_id, followed_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [followerId, followedId],
    );
    return (rowCount ?? 0) > 0;
  }

  async unfollow(followerId: string, followedId: string): Promise<boolean> {
    if (!isUuid(followerId) || !isUuid(followedId)) return false;
    const { rowCount } = await this.pool.query(
      `DELETE FROM follows WHERE follower_id = $1 AND followed_id = $2`,
      [followerId, followedId],
    );
    return (rowCount ?? 0) > 0;
  }

  async followRelationship(playerId: string, peerId: string): Promise<Pick<SocialProfileDetails, 'following' | 'followsMe'>> {
    const { rows: [relationship] } = await this.pool.query<{ following: boolean; followsMe: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2) AS following,
              EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followed_id = $1) AS "followsMe"`,
      [playerId, peerId],
    );
    return relationship;
  }

  async profileDetails(playerId: string, peerId: string, from: Date, to: Date): Promise<SocialProfileDetails> {
    const { rows: [row] } = await this.pool.query<{
      following: boolean;
      follows_me: boolean;
      follower_count: number;
      following_count: number;
      activity_count: number;
      distance_meters: number;
      duration_seconds: number;
    }>(
      // Compteurs : les comptes restreints sont retranchés en partant de l'index partiel,
      // sans relire la fiche de chaque abonné.
      `WITH relationship AS (
         SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2) AS following,
                EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followed_id = $1) AS follows_me
       )
       SELECT relationship.*,
              (SELECT COUNT(*)::int FROM follows f
                WHERE f.followed_id = $2
                  AND NOT EXISTS (SELECT 1 FROM players r
                                   WHERE r.id = f.follower_id AND ${restrictedAccountSql('r')})
              ) AS follower_count,
              (SELECT COUNT(*)::int FROM follows f
                WHERE f.follower_id = $2
                  AND NOT EXISTS (SELECT 1 FROM players r
                                   WHERE r.id = f.followed_id AND ${restrictedAccountSql('r')})
              ) AS following_count,
              summary.*
         FROM relationship
         CROSS JOIN LATERAL (
           SELECT COUNT(*)::int AS activity_count,
                  COALESCE(SUM(distance_meters), 0)::float8 AS distance_meters,
                  COALESCE(SUM(duration_seconds), 0)::float8 AS duration_seconds
             FROM activities
            WHERE relationship.following AND player_id = $2 AND started_at >= $3 AND started_at < $4
         ) summary`,
      [playerId, peerId, from, to],
    );
    return {
      following: row.following,
      followsMe: row.follows_me,
      followerCount: row.follower_count,
      followingCount: row.following_count,
      activitySummary: row.following ? {
        activityCount: row.activity_count,
        distanceMeters: row.distance_meters,
        durationSeconds: row.duration_seconds,
      } : null,
    };
  }

  async listFollowing(playerId: string): Promise<PublicPlayer[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<PublicPlayerRow>(
      `SELECT ${PUBLIC_COLUMNS}
         FROM follows f JOIN players p ON p.id = f.followed_id
        WHERE f.follower_id = $1
          AND ${visibleAccountSql('p')}
        ORDER BY lower(p.username)`,
      [playerId],
    );
    return rows.map(toPublicPlayer);
  }

  async searchPlayers(query: string, excludeId: string, limit: number): Promise<PublicPlayer[]> {
    const { rows } = await this.pool.query<PublicPlayerRow>(
      `SELECT ${PUBLIC_COLUMNS}
         FROM players p
        WHERE p.id::text <> $1
          AND ($2 = '' OR p.username ILIKE $3)
          AND ${visibleAccountSql('p')}
        ORDER BY lower(p.username)
        LIMIT $4`,
      [excludeId, query, likePattern(query), limit],
    );
    return rows.map(toPublicPlayer);
  }

  async friendsStatsBetween(
    playerId: string,
    excludeIds: string[],
    from: Date,
    to: Date,
    sport?: ActivityType,
  ): Promise<PlayerPeriodStats[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<
      PublicPlayerRow & {
        distance_meters: string;
        activity_count: string;
        progress_points: string;
        contribution: string;
      }
    >(
      `WITH members AS (
         SELECT $1::uuid AS id
         UNION
         SELECT f.followed_id
           FROM follows f
           JOIN players fp ON fp.id = f.followed_id
          WHERE f.follower_id = $1
            AND NOT (f.followed_id = ANY($4::uuid[]))
            AND ${visibleActivitiesOfFollowed('f', 'fp')}
            AND ${visibleAccountSql('fp')}
       ),
       activity_totals AS (
         SELECT a.player_id,
                SUM(a.distance_meters) AS distance_meters,
                COUNT(*) AS activity_count,
                SUM(a.xp_earned) AS progress_points
           FROM activities a
           JOIN members m ON m.id = a.player_id
          WHERE a.started_at >= $2 AND a.started_at < $3
            AND ($5::text IS NULL OR a.activity_type = $5)
          GROUP BY a.player_id
       ),
       -- Une contribution sans date (antérieure à la migration 038) ne compte dans aucune période.
       contribution_totals AS (
         SELECT c.player_id, SUM(c.confirmed_damage) AS contribution
           FROM raid_contributions c
           JOIN members m ON m.id = c.player_id
          WHERE c.created_at >= $2 AND c.created_at < $3
          GROUP BY c.player_id
       )
       SELECT ${PUBLIC_COLUMNS},
              COALESCE(t.distance_meters, 0) AS distance_meters,
              COALESCE(t.activity_count, 0) AS activity_count,
              COALESCE(t.progress_points, 0) AS progress_points,
              COALESCE(c.contribution, 0) AS contribution
         FROM members m
         JOIN players p ON p.id = m.id
         LEFT JOIN activity_totals t ON t.player_id = p.id
         LEFT JOIN contribution_totals c ON c.player_id = p.id`,
      [playerId, from, to, excludeIds.filter(isUuid), sport ?? null],
    );
    return rows.map((row) => ({
      player: toPublicPlayer(row),
      distanceMeters: Number(row.distance_meters),
      activityCount: Number(row.activity_count),
      progressPoints: Number(row.progress_points),
      contribution: Number(row.contribution),
    }));
  }

  async friendsActivities(playerId: string, excludeIds: string[], limit: number): Promise<FriendActivityRecord[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<
      PublicPlayerRow & {
        activity_id: string;
        activity_type: FriendActivity['activityType'];
        started_at: Date;
        duration_seconds: number;
        distance_meters: number;
        elevation_gain_meters: number;
        track: string | null;
        track_visibility: TrackVisibility;
        track_mask_meters: TrackMaskMeters;
        track_mask_seed: string;
      }
    >(
      // Tracé allégé à ~3 m par PostGIS (extrémités gardées), et seulement pour une carte
      // montrée aux abonnés : le service le masque avant l'envoi (followerThumbnail).
      `SELECT a.id AS activity_id, a.activity_type, a.started_at, a.duration_seconds,
              a.distance_meters, a.elevation_gain_meters, ${PUBLIC_COLUMNS},
              CASE WHEN p.track_visibility = 'followers'
                   THEN ST_AsGeoJSON(ST_Simplify(a.track, 0.00003, true)) END AS track,
              p.track_visibility, p.track_mask_meters, p.track_mask_seed
         FROM follows f
         JOIN activities a ON a.player_id = f.followed_id
         JOIN players p ON p.id = a.player_id
        WHERE f.follower_id = $1
          AND NOT (f.followed_id = ANY($3::uuid[]))
          AND ${visibleActivitiesOfFollowed('f', 'p')}
          AND ${visibleAccountSql('p')}
        ORDER BY a.started_at DESC, a.created_at DESC
        LIMIT $2`,
      [playerId, limit, excludeIds.filter(isUuid)],
    );
    return rows.map((row) => ({
      id: row.activity_id,
      player: toPublicPlayer(row),
      activityType: row.activity_type,
      startedAt: row.started_at,
      durationSeconds: row.duration_seconds,
      distanceMeters: row.distance_meters,
      elevationGainMeters: row.elevation_gain_meters,
      track: row.track ? parseTrack(row.track) : null,
      trackPrivacy: {
        visibility: row.track_visibility,
        maskMeters: row.track_mask_meters,
        seed: row.track_mask_seed,
      },
    }));
  }

  async activityStarts(playerId: string, limit: number): Promise<ActivityStart[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<{ lng: number; lat: number; started_at: Date }>(
      `SELECT ST_X(ST_StartPoint(track)) AS lng, ST_Y(ST_StartPoint(track)) AS lat, started_at
         FROM activities
        WHERE player_id = $1 AND track IS NOT NULL
        ORDER BY started_at DESC
        LIMIT $2`,
      [playerId, limit],
    );
    return rows.map((row) => ({
      longitude: Number(row.lng),
      latitude: Number(row.lat),
      startedAt: row.started_at,
    }));
  }

  async playersActiveNear(
    center: { longitude: number; latitude: number },
    radiusMeters: number,
    excludeIds: string[],
    limit: number,
  ): Promise<NearbyPlayer[]> {
    // Marge en degrés : la longitude se resserre avec la latitude.
    const cosLat = Math.max(0.01, Math.cos((center.latitude * Math.PI) / 180));
    const margin = radiusMeters / (METERS_PER_DEGREE * cosLat);
    const { rows } = await this.pool.query<PublicPlayerRow & { activity_count: string }>(
      `WITH center AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS geom)
       SELECT ${PUBLIC_COLUMNS}, COUNT(*) AS activity_count
         FROM activities a
         JOIN players p ON p.id = a.player_id
         CROSS JOIN center c
        WHERE a.track IS NOT NULL
          AND a.track && ST_Expand(c.geom, $4)
          AND ST_DWithin(ST_StartPoint(a.track)::geography, c.geom::geography, $3)
          AND NOT (a.player_id = ANY($5::uuid[]))
          -- Compte privé : sa zone de départ et son nombre de sorties sont réservés à ses amis.
          AND p.account_visibility <> 'private'
          AND ${visibleAccountSql('p')}
        GROUP BY p.id
        ORDER BY COUNT(*) DESC, lower(p.username)
        LIMIT $6`,
      [
        center.longitude,
        center.latitude,
        radiusMeters,
        margin,
        excludeIds.filter(isUuid),
        limit,
      ],
    );
    return rows.map((row) => ({
      player: toPublicPlayer(row),
      activityCount: Number(row.activity_count),
    }));
  }

  async followersNotFollowedBack(playerId: string, excludeIds: string[], limit: number): Promise<PublicPlayer[]> {
    if (!isUuid(playerId)) return [];
    // f : « il me suit » (index follows_followed_id_idx) ; back : « je le suis » (clé primaire).
    const { rows } = await this.pool.query<PublicPlayerRow>(
      `SELECT ${PUBLIC_COLUMNS}
         FROM follows f
         JOIN players p ON p.id = f.follower_id
        WHERE f.followed_id = $1
          AND NOT EXISTS (
                SELECT 1 FROM follows back
                 WHERE back.follower_id = $1 AND back.followed_id = f.follower_id)
          AND NOT (f.follower_id = ANY($2::uuid[]))
          AND ${visibleAccountSql('p')}
        ORDER BY f.created_at DESC, lower(p.username)
        LIMIT $3`,
      [playerId, excludeIds.filter(isUuid), limit],
    );
    return rows.map(toPublicPlayer);
  }

  async followedByMutualFriends(
    playerId: string,
    excludeIds: string[],
    limit: number,
  ): Promise<MutualFriendPlayer[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<PublicPlayerRow & { mutual_count: string; via_username: string }>(
      `WITH mutual AS (
         SELECT mine.followed_id AS friend_id
           FROM follows mine
           JOIN follows back
             ON back.follower_id = mine.followed_id AND back.followed_id = mine.follower_id
          WHERE mine.follower_id = $1
       )
       SELECT ${PUBLIC_COLUMNS},
              COUNT(*) AS mutual_count,
              (array_agg(friend.username ORDER BY lower(friend.username)))[1] AS via_username
         FROM mutual m
         JOIN follows theirs ON theirs.follower_id = m.friend_id
         JOIN players friend ON friend.id = m.friend_id
         JOIN players p ON p.id = theirs.followed_id
        WHERE theirs.followed_id <> $1
          AND p.account_visibility <> 'private'
          AND NOT EXISTS (
                SELECT 1 FROM follows already
                 WHERE already.follower_id = $1 AND already.followed_id = theirs.followed_id)
          AND NOT (theirs.followed_id = ANY($2::uuid[]))
          AND ${visibleAccountSql('p')}
          -- Un ami restreint ne sert plus d'intermédiaire : ni « Suivi par », ni dans le compte.
          AND ${visibleAccountSql('friend')}
        GROUP BY p.id
        ORDER BY COUNT(*) DESC, lower(p.username)
        LIMIT $3`,
      [playerId, excludeIds.filter(isUuid), limit],
    );
    return rows.map((row) => ({
      player: toPublicPlayer(row),
      mutualCount: Number(row.mutual_count),
      viaUsername: row.via_username,
    }));
  }
}
