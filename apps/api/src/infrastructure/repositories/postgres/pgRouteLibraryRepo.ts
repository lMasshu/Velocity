import type { Pool, PoolClient } from 'pg';
import type { ActivityType, CoordinatePair } from '../../../core/entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute } from '../../../core/entities/libraryRoute.js';
import type {
  ActivityPublication,
  AssignActivityInput,
  FounderMask,
  ImportedRouteInput,
  NearbyRoutesQuery,
  PendingActivityCursor,
  PublicRouteTrace,
  PublicTraceRefresh,
  PublicTraceRefreshResult,
  PublishRouteInput,
  PublishRouteResult,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
  RouteSort,
  StalePublicTrace,
} from '../../../core/ports/routeLibraryRepository.js';
import { restrictedAccountSql } from './accountRestriction.js';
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
  publisher_id: string | null;
  public_track: string | null;
  distance_meters: number;
  elevation_gain_meters: number;
  median_duration_seconds: number;
  is_loop: boolean;
  player_count: number;
  completion_count: number;
}

/** Seul le tracé public est lu pour un joueur : le tracé exact ne sert qu'au rattachement. */
const ROUTE_COLUMNS = `id, activity_type, name, import_ref, publisher_id, ST_AsGeoJSON(public_track) AS public_track,
  distance_meters, elevation_gain_meters, median_duration_seconds, is_loop, player_count,
  completion_count`;

/**
 * Un parcours n'est montré qu'avec un tracé public non vide : NULL tant que l'API ne l'a pas
 * calculé, vide quand il reste moins de 200 m visibles.
 */
const SHOWN_SQL = 'public_start IS NOT NULL';

/**
 * Parcours ouvert aux joueurs : communautaire fait par au moins `minPlayers` personnes
 * (paramètre `$n`), importé, ou publié par son auteur (#203). Celui d'un compte sanctionné
 * est caché, comme le reste de ce qu'il a créé, et réapparaît à la levée de la sanction.
 */
function openToPlayersSql(minPlayers: string): string {
  return `(player_count >= ${minPlayers} OR import_ref IS NOT NULL OR publisher_id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM players p
                           WHERE p.id = library_routes.publisher_id AND ${restrictedAccountSql('p')})`;
}

/**
 * Colonnes publiques tirées d'un MultiLineString GeoJSON (`$geometry`) : le tracé, et son
 * premier point visible, d'où se mesurent la distance, le rayon et le tri.
 */
function publicColumnsSql(geometry: string): { track: string; start: string } {
  const track = `ST_SetSRID(ST_GeomFromGeoJSON(${geometry}::text), 4326)`;
  return {
    track,
    start: `CASE WHEN ST_IsEmpty(${track}) THEN NULL ELSE ST_StartPoint(ST_GeometryN(${track}, 1))::geography END`,
  };
}

function toMultiLineGeoJson(pieces: CoordinatePair[][]): string {
  return JSON.stringify({ type: 'MultiLineString', coordinates: pieces });
}

/** Verrou de transaction partagé par tous les rattachements (voir assignActivity). */
export const LIBRARY_ROUTE_ASSIGN_LOCK = "hashtext('library_routes.assign')";

function parseLine(geoJson: string | null): CoordinatePair[] {
  if (!geoJson) return [];
  const parsed = JSON.parse(geoJson) as { coordinates?: number[][] };
  return (parsed.coordinates ?? []).map(([lng, lat]) => [lng, lat] as CoordinatePair);
}

function parseMultiLine(geoJson: string | null): CoordinatePair[][] {
  if (!geoJson) return [];
  const parsed = JSON.parse(geoJson) as { coordinates?: number[][][] };
  return (parsed.coordinates ?? []).map((piece) => piece.map(([lng, lat]) => [lng, lat] as CoordinatePair));
}

function toRoute(row: RouteRow): LibraryRoute {
  return {
    id: row.id,
    activityType: row.activity_type,
    name: row.name,
    source: row.import_ref !== null ? 'imported' : row.publisher_id !== null ? 'published' : 'community',
    publisherId: row.publisher_id,
    trace: parseMultiLine(row.public_track),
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
   * Transaction sous le verrou global des rattachements, partagé avec le recalcul des tracés
   * publics : deux sorties simultanées sur un tracé encore inconnu ne créent qu'un seul
   * parcours, et un parcours créé avec l'ancien rayon de son auteur est vu par le recalcul
   * qui suit un changement de ce rayon.
   */
  private async withAssignLock<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(${LIBRARY_ROUTE_ASSIGN_LOCK})`);
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async assignActivity({
    activity,
    endpointToleranceMeters,
    choose,
    newRoute,
  }: AssignActivityInput): Promise<RouteAssignment> {
    return this.withAssignLock((client) =>
      this.assignLocked(client, activity, endpointToleranceMeters, choose, newRoute),
    );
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
          AND publisher_id IS NULL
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
      const created = newRoute(await this.founderMask(client, activity.playerId));
      const visible = publicColumnsSql('$5');
      const { rows } = await client.query<{ id: string }>(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2::text), 4326) AS track)
         INSERT INTO library_routes (
           activity_type, track, start_point, end_point, is_loop,
           founder_id, public_track, public_start, public_mask_meters, public_mask_version
         )
         SELECT $1, track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, $3,
                $4, ${visible.track}, ${visible.start}, $6, $7
           FROM line
         RETURNING id`,
        [
          activity.activityType,
          toLineStringGeoJson(created.coordinates),
          created.isLoop,
          activity.playerId,
          toMultiLineGeoJson(created.publicTrace.pieces),
          created.publicTrace.maskMeters,
          created.publicTrace.maskVersion,
        ],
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

  /** Réglage actuel du joueur, lu sans verrou : il n'entre pas dans l'ordre des verrous. */
  private async founderMask(client: PoolClient, playerId: string): Promise<FounderMask | null> {
    const { rows } = await client.query<{ track_mask_meters: FounderMask['maskMeters']; track_mask_seed: string }>(
      'SELECT track_mask_meters, track_mask_seed FROM players WHERE id = $1',
      [playerId],
    );
    return rows[0] ? { maskMeters: rows[0].track_mask_meters, seed: rows[0].track_mask_seed } : null;
  }

  async saveImportedRoute(route: ImportedRouteInput): Promise<'created' | 'exists'> {
    const { rows } = await this.pool.query<{ id: string }>(
      `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($7::text), 4326) AS track)
       INSERT INTO library_routes (
         activity_type, name, import_ref, track, start_point, end_point, is_loop,
         distance_meters, elevation_gain_meters, median_duration_seconds,
         player_count, completion_count, public_track, public_start
       )
       SELECT $1, $2, $3, track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography,
              $4, $5, $6, 0, 0, 0, ST_Multi(track), ST_StartPoint(track)::geography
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

  /**
   * Sous le verrou des rattachements : un changement de rayon de l'auteur pendant la
   * publication est vu par son recalcul, et deux publications simultanées du même joueur ne
   * dépassent pas son plafond. L'index unique sur la sortie reste le dernier rempart.
   */
  async publishRoute({ activity, name, measures, maxPerPlayer, build }: PublishRouteInput): Promise<PublishRouteResult> {
    return this.withAssignLock(async (client) => {
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM library_routes WHERE published_activity_id = $1',
        [activity.id],
      );
      if (existing.rows[0]) return { status: 'already-published', routeId: existing.rows[0].id };

      const { rows: counted } = await client.query<{ published: number }>(
        'SELECT count(*)::int AS published FROM library_routes WHERE publisher_id = $1',
        [activity.playerId],
      );
      if (counted[0].published >= maxPerPlayer) return { status: 'limit-reached' };

      const founder = await this.founderMask(client, activity.playerId);
      if (!founder) return { status: 'author-not-found' };
      const draft = build(founder);
      if (!draft) return { status: 'too-short' };

      // Rayon appliqué (`publish_mask_meters`) : 0 pour un tracé entier, que le recalcul
      // garde ; sinon celui des parcours communautaires, qui suit la carte de l'auteur (#213).
      const visible = publicColumnsSql('$7');
      const { rows } = await client.query<{ id: string }>(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($2::text), 4326) AS track)
         INSERT INTO library_routes (
           activity_type, name, track, start_point, end_point, is_loop,
           distance_meters, elevation_gain_meters, median_duration_seconds, player_count, completion_count,
           founder_id, publisher_id, published_activity_id, published_at,
           public_track, public_start, public_mask_meters, publish_mask_meters, public_mask_version
         )
         SELECT $1, $3, track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, $4,
                $8, $9, $10, 0, 0,
                $5, $5, $6, now(),
                ${visible.track}, ${visible.start}, $11, $11, $12
           FROM line
         RETURNING id`,
        [
          activity.activityType,
          toLineStringGeoJson(draft.coordinates),
          name,
          draft.isLoop,
          activity.playerId,
          activity.id,
          toMultiLineGeoJson(draft.publicTrace.pieces),
          measures.distanceMeters,
          measures.elevationGainMeters,
          measures.durationSeconds,
          draft.publicTrace.maskMeters,
          draft.publicTrace.maskVersion,
        ],
      );
      return { status: 'published', routeId: rows[0].id };
    });
  }

  async findPublication(activityId: string): Promise<ActivityPublication | null> {
    if (!isUuid(activityId)) return null;
    const { rows } = await this.pool.query<{ id: string; name: string; shown: boolean }>(
      `SELECT id, name, ${SHOWN_SQL} AS shown FROM library_routes WHERE published_activity_id = $1`,
      [activityId],
    );
    return rows[0] ? { routeId: rows[0].id, name: rows[0].name, shown: rows[0].shown } : null;
  }

  async removePublishedRoute(routeId: string, publisherId: string): Promise<boolean> {
    if (!isUuid(routeId) || !isUuid(publisherId)) return false;
    const { rowCount } = await this.pool.query(
      'DELETE FROM library_routes WHERE id = $1 AND publisher_id = $2',
      [routeId, publisherId],
    );
    return (rowCount ?? 0) > 0;
  }

  async findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]> {
    const { rows } = await this.pool.query<RouteRow & { distance_from_origin: number }>(
      `SELECT ${ROUTE_COLUMNS},
              round(ST_Distance(public_start, origin))::int AS distance_from_origin
         FROM library_routes,
              (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography AS origin) o
        WHERE ${openToPlayersSql('$3')}
          AND ${SHOWN_SQL}
          AND activity_type = ANY($4::text[])
          AND ST_DWithin(public_start, origin, $5)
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
        WHERE id = $1 AND ${openToPlayersSql('$2')} AND ${SHOWN_SQL}`,
      [id, minPlayers],
    );
    return rows[0] ? toRoute(rows[0]) : null;
  }

  async refreshPublicTraces(input: PublicTraceRefresh): Promise<PublicTraceRefreshResult> {
    const result: PublicTraceRefreshResult = { refreshed: 0, failures: [] };
    let afterId: string | null = null;
    for (;;) {
      const cursor: string | null = afterId;
      const batch: StalePublicTrace[] = await this.withAssignLock((client) =>
        this.refreshBatch(client, input, cursor, result),
      );
      if (batch.length < input.batchSize) return result;
      afterId = batch[batch.length - 1].id;
    }
  }

  /**
   * Un lot de parcours périmés, relus sous le verrou avec le rayon actuel de leur auteur. Seul
   * un parcours publié en entier (`publish_mask_meters` à 0) garde son tracé sans masque ; les
   * autres prennent max(200 m, rayon de l'auteur), publications comprises (#213). Une API
   * antérieure à #210 peut encore en publier sans noter de rayon : le parcours est masqué.
   */
  private async refreshBatch(
    client: PoolClient,
    { minMaskMeters, maskVersion, founderId, compute, batchSize }: PublicTraceRefresh,
    afterId: string | null,
    result: PublicTraceRefreshResult,
  ): Promise<StalePublicTrace[]> {
    const { rows } = await client.query<{
      id: string;
      track: string;
      track_mask_meters: FounderMask['maskMeters'] | null;
      track_mask_seed: string | null;
      entire: boolean;
    }>(
      `SELECT r.id, ST_AsGeoJSON(r.track) AS track, p.track_mask_meters, p.track_mask_seed,
              (r.publisher_id IS NOT NULL AND r.publish_mask_meters IS NOT DISTINCT FROM 0) AS entire
         FROM library_routes r
         LEFT JOIN players p ON p.id = r.founder_id
        WHERE r.import_ref IS NULL
          AND ($2::uuid IS NULL OR r.founder_id = $2)
          AND ($3::uuid IS NULL OR r.id > $3)
          AND (r.public_track IS NULL
               OR r.public_mask_version IS DISTINCT FROM $5
               OR (p.id IS NOT NULL
                   AND r.public_mask_meters IS DISTINCT FROM
                       CASE WHEN r.publisher_id IS NOT NULL AND r.publish_mask_meters IS NOT DISTINCT FROM 0
                            THEN 0
                            ELSE GREATEST($1::int, p.track_mask_meters) END))
        ORDER BY r.id
        LIMIT $4`,
      [minMaskMeters, founderId, afterId, batchSize, maskVersion],
    );
    const batch: StalePublicTrace[] = rows.map((row) => ({
      id: row.id,
      coordinates: parseLine(row.track),
      founder:
        row.track_mask_meters === null || row.track_mask_seed === null
          ? null
          : { maskMeters: row.track_mask_meters, seed: row.track_mask_seed },
      entire: row.entire,
    }));

    for (const route of batch) {
      let trace: PublicRouteTrace;
      try {
        trace = compute(route);
      } catch (error) {
        result.failures.push({ routeId: route.id, error });
        continue;
      }
      // Le rayon d'un parcours publié suit son tracé public : 0 y désigne toujours un
      // parcours publié en entier, seul cas que ce recalcul distingue.
      const visible = publicColumnsSql('$2');
      await client.query(
        `UPDATE library_routes
            SET public_track = ${visible.track}, public_start = ${visible.start},
                public_mask_meters = $3, public_mask_version = $4,
                publish_mask_meters = CASE WHEN publisher_id IS NOT NULL THEN $3 ELSE publish_mask_meters END
          WHERE id = $1`,
        [route.id, toMultiLineGeoJson(trace.pieces), trace.maskMeters, trace.maskVersion],
      );
      result.refreshed += 1;
    }
    return batch;
  }

  async completeLegacyRoutes(): Promise<void> {
    // Le premier rattachement partage la transaction, donc le now(), de la création du
    // parcours (même règle que pgPrivacyErasure.ts).
    await this.pool.query(
      `UPDATE library_routes r
          SET founder_id = a.player_id
         FROM library_route_completions c
         JOIN activities a ON a.id = c.activity_id
        WHERE r.founder_id IS NULL
          AND r.import_ref IS NULL
          AND r.public_track IS NULL
          AND c.route_id = r.id
          AND c.created_at = r.created_at`,
    );
    await this.pool.query(
      `UPDATE library_routes
          SET public_track = ST_Multi(track), public_start = start_point
        WHERE import_ref IS NOT NULL AND public_track IS NULL`,
    );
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
