import type { Pool, PoolClient } from 'pg';
import type { ActivityType, CoordinatePair } from '../../../core/entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute } from '../../../core/entities/libraryRoute.js';
import type {
  AssignActivityInput,
  ImportedRouteInput,
  NearbyRoutesQuery,
  PendingActivityCursor,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
  RouteSort,
} from '../../../core/ports/routeLibraryRepository.js';
import { toLineStringGeoJson } from './pgActivityRepo.js';
import { isUuid } from './pgErrors.js';

/** Liste blanche des tris : `ORDER BY` ne reçoit jamais de texte du client. */
const ORDER_BY: Record<RouteSort, string> = {
  nearest: 'distance_from_origin, player_count DESC, id',
  shortest: 'distance_meters, distance_from_origin, id',
  longest: 'distance_meters DESC, distance_from_origin, id',
  popular: 'player_count DESC, completion_count DESC, distance_from_origin, id',
};

interface RouteRow {
  id: string;
  activity_type: ActivityType;
  name: string | null;
  import_ref: string | null;
  track: string;
  distance_meters: number;
  elevation_gain_meters: number;
  median_duration_seconds: number;
  is_loop: boolean;
  player_count: number;
  completion_count: number;
}

const ROUTE_COLUMNS = `id, activity_type, name, import_ref, ST_AsGeoJSON(track) AS track,
  distance_meters, elevation_gain_meters, median_duration_seconds, is_loop, player_count,
  completion_count`;

/** Verrou de transaction partagé par tous les rattachements (voir assignActivity). */
export const LIBRARY_ROUTE_ASSIGN_LOCK = "hashtext('library_routes.assign')";

function parseLine(geoJson: string | null): CoordinatePair[] {
  if (!geoJson) return [];
  const parsed = JSON.parse(geoJson) as { coordinates?: number[][] };
  return (parsed.coordinates ?? []).map(([lng, lat]) => [lng, lat] as CoordinatePair);
}

function toRoute(row: RouteRow): LibraryRoute {
  return {
    id: row.id,
    activityType: row.activity_type,
    name: row.name,
    source: row.import_ref === null ? 'community' : 'imported',
    coordinates: parseLine(row.track),
    distanceMeters: row.distance_meters,
    elevationGainMeters: row.elevation_gain_meters,
    medianDurationSeconds: row.median_duration_seconds,
    isLoop: row.is_loop,
    playerCount: row.player_count,
    completionCount: row.completion_count,
  };
}

export class PgRouteLibraryRepository implements RouteLibraryRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * Un verrou de transaction global sérialise les rattachements : deux sorties
   * simultanées sur un tracé encore inconnu ne créent qu'un seul parcours.
   */
  async assignActivity({
    activity,
    endpointToleranceMeters,
    choose,
    newRoute,
  }: AssignActivityInput): Promise<RouteAssignment> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(${LIBRARY_ROUTE_ASSIGN_LOCK})`);
      const outcome = await this.assignLocked(client, activity, endpointToleranceMeters, choose, newRoute);
      await client.query('COMMIT');
      return outcome;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async assignLocked(
    client: PoolClient,
    activity: RouteActivity,
    toleranceMeters: number,
    choose: AssignActivityInput['choose'],
    newRoute: AssignActivityInput['newRoute'],
  ): Promise<RouteAssignment> {
    const already = await client.query(
      'SELECT 1 FROM library_route_completions WHERE activity_id = $1',
      [activity.id],
    );
    if (already.rowCount) return 'already-assigned';

    const [startLng, startLat] = activity.coordinates[0];
    const [endLng, endLat] = activity.coordinates[activity.coordinates.length - 1];
    const { rows: candidates } = await client.query<{ id: string; track: string; distance_meters: number }>(
      `SELECT id, ST_AsGeoJSON(track) AS track, distance_meters
         FROM library_routes
        WHERE activity_type = $1
          AND ST_DWithin(start_point, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $6)
          AND ST_DWithin(end_point, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6)`,
      [activity.activityType, startLng, startLat, endLng, endLat, toleranceMeters],
    );
    let routeId = choose(
      candidates.map((row) => ({
        id: row.id,
        coordinates: parseLine(row.track),
        distanceMeters: row.distance_meters,
      })),
    );
    const outcome: RouteAssignment = routeId ? 'joined' : 'created';
    if (!routeId) {
      const created = newRoute();
      const { rows } = await client.query<{ id: string }>(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2::text), 4326) AS track)
         INSERT INTO library_routes (activity_type, track, start_point, end_point, is_loop)
         SELECT $1, track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, $3
           FROM line
         RETURNING id`,
        [activity.activityType, toLineStringGeoJson(created.coordinates), created.isLoop],
      );
      routeId = rows[0].id;
    }
    await client.query(
      'INSERT INTO library_route_completions (activity_id, route_id) VALUES ($1, $2)',
      [activity.id, routeId],
    );
    // Médianes et compteurs relus depuis les sorties : un passage supprimé avec son
    // compte disparaît du calcul au rattachement suivant.
    await client.query(
      `UPDATE library_routes r
          SET player_count = s.players,
              completion_count = s.passages,
              distance_meters = s.distance,
              elevation_gain_meters = s.elevation,
              median_duration_seconds = s.duration
         FROM (SELECT COUNT(DISTINCT a.player_id)::int AS players,
                      COUNT(*)::int AS passages,
                      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.distance_meters))::int AS distance,
                      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.elevation_gain_meters))::int AS elevation,
                      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY a.duration_seconds))::int AS duration
                 FROM library_route_completions c
                 JOIN activities a ON a.id = c.activity_id
                WHERE c.route_id = $1) s
        WHERE r.id = $1`,
      [routeId],
    );
    return outcome;
  }

  async saveImportedRoute(route: ImportedRouteInput): Promise<'created' | 'exists'> {
    const { rows } = await this.pool.query<{ id: string }>(
      `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($7::text), 4326) AS track)
       INSERT INTO library_routes (
         activity_type, name, import_ref, track, start_point, end_point, is_loop,
         distance_meters, elevation_gain_meters, median_duration_seconds,
         player_count, completion_count
       )
       SELECT $1, $2, $3, track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography,
              $4, $5, $6, 0, 0, 0
         FROM line
       ON CONFLICT (import_ref) DO NOTHING
       RETURNING id`,
      [
        route.activityType,
        route.name,
        route.importRef,
        route.isLoop,
        Math.round(route.distanceMeters),
        Math.round(route.elevationGainMeters),
        toLineStringGeoJson(route.coordinates),
      ],
    );
    return rows.length > 0 ? 'created' : 'exists';
  }

  async findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]> {
    const { rows } = await this.pool.query<RouteRow & { distance_from_origin: number }>(
      `SELECT ${ROUTE_COLUMNS},
              round(ST_Distance(start_point, origin))::int AS distance_from_origin
         FROM library_routes,
              (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS origin) o
        WHERE (player_count >= $3 OR import_ref IS NOT NULL)
          AND activity_type = ANY($4::text[])
          AND ST_DWithin(start_point, origin, $5)
        ORDER BY ${ORDER_BY[query.sort]}
        LIMIT $6`,
      [
        query.origin.longitude,
        query.origin.latitude,
        query.minPlayers,
        [...query.sports],
        query.radiusMeters,
        query.limit,
      ],
    );
    return rows.map((row) => ({ ...toRoute(row), distanceFromOriginMeters: row.distance_from_origin }));
  }

  async findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null> {
    if (!isUuid(id)) return null;
    const { rows } = await this.pool.query<RouteRow>(
      `SELECT ${ROUTE_COLUMNS} FROM library_routes
        WHERE id = $1 AND (player_count >= $2 OR import_ref IS NOT NULL)`,
      [id, minPlayers],
    );
    return rows[0] ? toRoute(rows[0]) : null;
  }

  async findUnassignedActivities(
    sports: readonly ActivityType[],
    minDistanceMeters: number,
    after: PendingActivityCursor | null,
    limit: number,
  ): Promise<RouteActivity[]> {
    const { rows } = await this.pool.query<{
      id: string;
      player_id: string;
      activity_type: ActivityType;
      started_at: Date;
      track: string;
      distance_meters: number;
      elevation_gain_meters: number;
      duration_seconds: number;
    }>(
      `SELECT a.id, a.player_id, a.activity_type, a.started_at, ST_AsGeoJSON(a.track) AS track,
              a.distance_meters, a.elevation_gain_meters, a.duration_seconds
         FROM activities a
        WHERE a.track IS NOT NULL
          AND a.activity_type = ANY($1::text[])
          AND a.distance_meters >= $2
          AND NOT EXISTS (SELECT 1 FROM library_route_completions c WHERE c.activity_id = a.id)
          AND ($3::timestamptz IS NULL OR (a.started_at, a.id) > ($3::timestamptz, $4::uuid))
        ORDER BY a.started_at, a.id
        LIMIT $5`,
      [[...sports], minDistanceMeters, after?.startedAt ?? null, after?.id ?? null, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      playerId: row.player_id,
      activityType: row.activity_type,
      startedAt: row.started_at,
      coordinates: parseLine(row.track),
      distanceMeters: row.distance_meters,
      elevationGainMeters: row.elevation_gain_meters,
      durationSeconds: row.duration_seconds,
    }));
  }
}
