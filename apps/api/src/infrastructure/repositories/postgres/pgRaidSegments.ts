import type { ClientBase } from 'pg';
import type { RaidSample } from '../../../core/ports/raidRepository.js';

export interface RaidZoneInterval {
  raidId: string;
  from: number;
  to: number;
}

export async function findRaidZoneIntervals(
  db: Pick<ClientBase, 'query'>,
  start: RaidSample,
  end: RaidSample,
): Promise<RaidZoneInterval[]> {
  const { rows } = await db.query<RaidZoneInterval>(`
    WITH segment AS (
      SELECT ST_MakeLine(
        ST_SetSRID(ST_MakePoint($1, $2), 4326),
        ST_SetSRID(ST_MakePoint($3, $4), 4326)
      ) AS track
    ), zone_parts AS (
      SELECT r.id, s.track, r.opens_at, COALESCE(r.finished_at, r.expires_at) AS closes_at,
        (ST_Dump(ST_CollectionExtract(ST_Intersection(
        s.track, COALESCE(r.territory, ST_Buffer(r.location::geography, r.radius_meters)::geometry)
      ), 2))).geom AS part
      FROM raids r CROSS JOIN segment s
      WHERE r.opens_at < $6::timestamptz
        AND (
          (r.status = 'active' AND r.finished_at IS NULL)
          OR r.finished_at IS NOT NULL
        )
        AND COALESCE(r.finished_at, r.expires_at, 'infinity') > $5::timestamptz
        AND CASE WHEN r.territory IS NULL THEN
          ST_DWithin(r.location::geography, s.track::geography, r.radius_meters)
        ELSE ST_Intersects(r.territory, s.track) END
    ), fractions AS (
      SELECT id, ST_LineLocatePoint(track, ST_StartPoint(part)) AS a,
        ST_LineLocatePoint(track, ST_EndPoint(part)) AS b,
        EXTRACT(EPOCH FROM (opens_at - $5::timestamptz)) / duration AS opening,
        EXTRACT(EPOCH FROM (closes_at - $5::timestamptz)) / duration AS closing
      FROM zone_parts
      CROSS JOIN LATERAL (SELECT NULLIF(EXTRACT(EPOCH FROM ($6::timestamptz - $5::timestamptz)), 0) AS duration) d
      WHERE duration > 0
    ), clipped AS (
      SELECT id, GREATEST(LEAST(a,b), opening)::float8 AS "from",
        LEAST(GREATEST(a,b), closing)::float8 AS "to"
      FROM fractions
    )
    SELECT id AS "raidId", "from", "to"
    FROM clipped WHERE "from" < "to" ORDER BY "from", id
  `, [start.longitude, start.latitude, end.longitude, end.latitude, start.recordedAt, end.recordedAt]);
  return rows;
}
