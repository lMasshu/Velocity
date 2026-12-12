import type { ClientBase } from 'pg';
import type { RaidSample } from '../../../core/ports/raidRepository.js';

import type { RaidZoneInterval } from '../../../core/services/raidTarget.js';

export interface RaidSegment {
  start: RaidSample;
  end: RaidSample;
}

export async function findRaidZoneIntervals(
  db: Pick<ClientBase, 'query'>,
  start: RaidSample,
  end: RaidSample,
  raidIds?: string[],
): Promise<RaidZoneInterval[]> {
  const [intervals] = await findRaidZoneIntervalsBatch(db, [{ start, end }], raidIds);
  return intervals;
}

/**
 * Portions de chaque segment qui tombent dans une zone de défi collectif, en une seule requête
 * pour tout un lot (résultat dans l'ordre des segments). Une requête par segment relisait et
 * décompressait chaque contour (le national dépasse 2 000 points) : ~27 ms par segment, soit
 * 0,8 s par lot de 30 positions, sous le verrou des défis. `zones` est matérialisée et
 * `ST_Force2D` (sans effet sur ces contours en 2D) en donne une copie décompressée une fois
 * par lot : ~10 ms par lot, résultats identiques.
 */
export async function findRaidZoneIntervalsBatch(
  db: Pick<ClientBase, 'query'>,
  segments: RaidSegment[],
  raidIds?: string[],
): Promise<RaidZoneInterval[][]> {
  if (!segments.length) return [];
  const { rows } = await db.query<RaidZoneInterval & { segment: string }>(`
    WITH segment AS (
      SELECT s.i, ST_MakeLine(
        ST_SetSRID(ST_MakePoint(s.x1, s.y1), 4326),
        ST_SetSRID(ST_MakePoint(s.x2, s.y2), 4326)
      ) AS track, s.t1::timestamptz AS t1, s.t2::timestamptz AS t2
      FROM unnest($1::float8[], $2::float8[], $3::float8[], $4::float8[], $5::text[], $6::text[])
        WITH ORDINALITY AS s(x1, y1, x2, y2, t1, t2, i)
    ), zones AS MATERIALIZED (
      SELECT r.id, r.opens_at, LEAST(r.finished_at, r.expires_at) AS closes_at,
        r.territory IS NULL AS circle, r.location, r.radius_meters,
        ST_Force2D(COALESCE(r.territory, ST_Buffer(r.location::geography, r.radius_meters)::geometry)) AS zone
      FROM raids r
      WHERE ($7::uuid[] IS NULL OR r.id = ANY($7))
        AND ((r.status = 'active' AND r.finished_at IS NULL) OR r.finished_at IS NOT NULL)
        AND r.opens_at < (SELECT max(t2) FROM segment)
        AND LEAST(r.finished_at, r.expires_at, 'infinity') > (SELECT min(t1) FROM segment)
    ), zone_parts AS (
      SELECT s.i, z.id, s.track, s.t1, s.t2, z.opens_at, z.closes_at,
        ST_Transform(z.location, 2154) AS centre,
        (ST_Dump(ST_CollectionExtract(CASE WHEN ST_Covers(z.zone, s.track) THEN s.track
          ELSE ST_Intersection(s.track, z.zone) END, 2))).geom AS part
      FROM zones z JOIN segment s ON z.opens_at < s.t2 AND LEAST(z.closes_at, 'infinity') > s.t1
        AND CASE WHEN z.circle THEN
          ST_DWithin(z.location::geography, s.track::geography, z.radius_meters)
        ELSE ST_Intersects(z.zone, s.track) END
    ), fractions AS (
      SELECT i, id, ST_LineLocatePoint(track, ST_StartPoint(part)) AS a,
        ST_LineLocatePoint(track, ST_EndPoint(part)) AS b,
        power(ST_Distance(centre, ST_Transform(ST_StartPoint(track), 2154)), 2) AS start_sq,
        power(ST_Distance(centre, ST_Transform(ST_EndPoint(track), 2154)), 2) AS end_sq,
        EXTRACT(EPOCH FROM (opens_at - t1)) / duration AS opening,
        EXTRACT(EPOCH FROM (closes_at - t1)) / duration AS closing
      FROM zone_parts
      CROSS JOIN LATERAL (SELECT NULLIF(EXTRACT(EPOCH FROM (t2 - t1)), 0) AS duration) d
      WHERE duration > 0
    ), clipped AS (
      SELECT i, id, start_sq, end_sq, GREATEST(LEAST(a,b), opening)::float8 AS "from",
        LEAST(GREATEST(a,b), closing)::float8 AS "to"
      FROM fractions
    )
    SELECT i AS segment, id AS "raidId", "from", "to", start_sq AS "distanceStartSq", end_sq AS "distanceEndSq"
    FROM clipped WHERE "from" < "to" ORDER BY i, "from", id
  `, [
    segments.map(({ start }) => start.longitude), segments.map(({ start }) => start.latitude),
    segments.map(({ end }) => end.longitude), segments.map(({ end }) => end.latitude),
    segments.map(({ start }) => start.recordedAt), segments.map(({ end }) => end.recordedAt),
    raidIds ?? null,
  ]);
  const intervals = segments.map((): RaidZoneInterval[] => []);
  for (const { segment, ...interval } of rows) intervals[Number(segment) - 1].push(interval);
  return intervals;
}
