import type { Pool } from 'pg';
import { z } from 'zod';
import type { CoordinatePair } from '../../../core/entities/activity.js';
import {
  avatarPath,
  type AccountVisibility,
  type PracticedSport,
  type PublicPlayer,
} from '../../../core/entities/player.js';
import type {
  ActivityStart,
  FriendActivity,
  ISocialRepository,
  MutualFriendPlayer,
  NearbyPlayer,
  PlayerDistance,
  SocialProfileDetails,
  SocialRelation,
} from '../../../core/ports/socialRepository.js';
import { traceThumbnail } from '../../../core/services/activitySeries.js';
import { restrictedAccountSql, visibleAccountSql } from './accountRestriction.js';
import { isUuid } from './pgErrors.js';

export interface PublicPlayerRow {
  id: string;
  username: string;
  level: number;
  experience: number;
  created_at: Date;
  avatar_updated_at: Date | null;
  practiced_sport: PracticedSport | null;
  account_visibility: AccountVisibility;
}

/** Champs publics d'un joueur, communs à toutes les listes (le sport pratiqué est visible de tous). */
export const PUBLIC_COLUMNS =
  'p.id, p.username, p.level, p.experience, p.created_at, p.avatar_updated_at, p.practiced_sport, p.account_visibility';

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

/**
 * Marge du masque des vignettes. Le tampon PostGIS est un polygone à 32 côtés inscrit dans
 * le cercle (0,5 % plus proche au milieu d'un côté), la haversine des tests et du mobile
 * compte sur une sphère (jusqu'à 0,3 % de moins que l'ellipsoïde) et l'arrondi à 5 décimales
 * déplace un point de 0,7 m au plus. Avec 1 % de plus, aucune position d'une vignette n'est
 * à moins de 99 % du rayon, même à 100 m.
 */
const TRACE_MASK_MARGIN = 1.01;

/** Tolérance de simplification, en part de la plus grande dimension du tracé. */
const TRACE_SIMPLIFY_FRACTION = 1 / 200;

/**
 * Vignette d'une sortie du fil (`feed.activity_id`), calculée après la limite du fil pour
 * ne traiter que les sorties renvoyées. Le départ et l'arrivée sont retirés du tracé réel
 * (ST_Difference) avant la simplification : la coupe suit le vrai parcours, et seule la
 * partie visible est simplifiée.
 *
 * Un tracé entièrement couvert par le masque ne passe pas par ST_Difference : avec GEOS 3.9.0
 * (celui de l'image postgis/postgis:16-3.4), la différence d'une ligne parfaitement
 * horizontale ou verticale couverte par le masque renvoie la ligne entière.
 * $4 : marge du masque, $5 : part de l'emprise servant de tolérance.
 */
const TRACE_THUMBNAIL_SQL = `(
  SELECT ST_AsGeoJSON(ST_Simplify(
           CASE WHEN t.privacy_radius_meters = 0 THEN t.track
                WHEN ST_CoveredBy(t.track, ends.mask) THEN NULL
                ELSE ST_Difference(t.track, ends.mask)
           END,
           GREATEST(ST_XMax(t.track) - ST_XMin(t.track), ST_YMax(t.track) - ST_YMin(t.track)) * $5::float8),
         5)
    FROM activities t
   CROSS JOIN LATERAL (
     SELECT ST_Union(
              ST_Buffer(ST_StartPoint(t.track)::geography, t.privacy_radius_meters * $4::float8)::geometry,
              ST_Buffer(ST_EndPoint(t.track)::geography, t.privacy_radius_meters * $4::float8)::geometry) AS mask
   ) ends
   WHERE t.id = feed.activity_id AND t.track IS NOT NULL)`;

const geoJsonLine = z.array(z.tuple([z.number(), z.number()]));
const lineStringSchema = z.object({ type: z.literal('LineString'), coordinates: geoJsonLine });
const multiLineStringSchema = z.object({ type: z.literal('MultiLineString'), coordinates: z.array(geoJsonLine) });

/** Ce que ST_AsGeoJSON peut rendre pour un tracé découpé : lignes, collection, ou géométrie vide. */
const traceGeoJsonSchema = z.discriminatedUnion('type', [
  lineStringSchema,
  multiLineStringSchema,
  z.object({
    type: z.literal('GeometryCollection'),
    geometries: z.array(z.discriminatedUnion('type', [lineStringSchema, multiLineStringSchema])),
  }),
]);

type TraceGeoJson = z.infer<typeof traceGeoJsonSchema>;

function lineParts(geometry: TraceGeoJson): CoordinatePair[][] {
  switch (geometry.type) {
    case 'LineString':
      return [geometry.coordinates];
    case 'MultiLineString':
      return geometry.coordinates;
    case 'GeometryCollection':
      return geometry.geometries.flatMap(lineParts);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Vignette lue en base, validée avant usage. Une géométrie inattendue donne une sortie sans
 * vignette plutôt qu'un fil en erreur : c'est la variante la plus sûre pour la vie privée.
 */
export function traceFromGeoJson(geoJson: string | null): CoordinatePair[][] | null {
  if (geoJson === null) return null;
  const parsed = traceGeoJsonSchema.safeParse(parseJson(geoJson));
  return parsed.success ? traceThumbnail(lineParts(parsed.data)) : null;
}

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

  async relation(playerId: string, peerId: string): Promise<SocialRelation> {
    if (!isUuid(playerId) || !isUuid(peerId)) return { following: false, followsMe: false };
    const { rows: [row] } = await this.pool.query<{ following: boolean; follows_me: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM follows WHERE follower_id = $1 AND followed_id = $2) AS following,
              EXISTS (SELECT 1 FROM follows WHERE follower_id = $2 AND followed_id = $1) AS follows_me`,
      [playerId, peerId],
    );
    return { following: row.following, followsMe: row.follows_me };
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

  async friendsDistanceBetween(
    playerId: string,
    excludeIds: string[],
    from: Date,
    to: Date,
  ): Promise<PlayerDistance[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<
      PublicPlayerRow & { distance_meters: string; activity_count: string }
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
       )
       SELECT ${PUBLIC_COLUMNS},
              COALESCE(SUM(a.distance_meters), 0) AS distance_meters,
              COUNT(a.id) AS activity_count
         FROM members m
         JOIN players p ON p.id = m.id
         LEFT JOIN activities a
                ON a.player_id = p.id AND a.started_at >= $2 AND a.started_at < $3
        GROUP BY p.id`,
      [playerId, from, to, excludeIds.filter(isUuid)],
    );
    return rows.map((row) => ({
      player: toPublicPlayer(row),
      distanceMeters: Number(row.distance_meters),
      activityCount: Number(row.activity_count),
    }));
  }

  async friendsActivities(playerId: string, excludeIds: string[], limit: number): Promise<FriendActivity[]> {
    if (!isUuid(playerId)) return [];
    const { rows } = await this.pool.query<
      PublicPlayerRow & {
        activity_id: string;
        activity_type: FriendActivity['activityType'];
        started_at: Date;
        duration_seconds: number;
        distance_meters: number;
        elevation_gain_meters: number;
        trace: string | null;
      }
    >(
      `SELECT feed.*, ${TRACE_THUMBNAIL_SQL} AS trace
         FROM (
           SELECT a.id AS activity_id, a.activity_type, a.started_at, a.created_at AS activity_created_at,
                  a.duration_seconds, a.distance_meters, a.elevation_gain_meters, ${PUBLIC_COLUMNS}
             FROM follows f
             JOIN activities a ON a.player_id = f.followed_id
             JOIN players p ON p.id = a.player_id
            WHERE f.follower_id = $1
              AND NOT (f.followed_id = ANY($3::uuid[]))
              AND ${visibleActivitiesOfFollowed('f', 'p')}
              AND ${visibleAccountSql('p')}
            ORDER BY a.started_at DESC, a.created_at DESC
            LIMIT $2
         ) feed
        ORDER BY feed.started_at DESC, feed.activity_created_at DESC`,
      [playerId, limit, excludeIds.filter(isUuid), TRACE_MASK_MARGIN, TRACE_SIMPLIFY_FRACTION],
    );
    return rows.map((row) => ({
      id: row.activity_id,
      player: toPublicPlayer(row),
      activityType: row.activity_type,
      startedAt: row.started_at,
      durationSeconds: row.duration_seconds,
      distanceMeters: row.distance_meters,
      elevationGainMeters: row.elevation_gain_meters,
      trace: traceFromGeoJson(row.trace),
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
