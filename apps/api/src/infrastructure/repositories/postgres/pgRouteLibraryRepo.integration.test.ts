import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../../../core/entities/activity.js';
import { RouteLibraryService } from '../../../core/services/routeLibrary.js';
import { toLineStringGeoJson } from './pgActivityRepo.js';
import { PgRouteLibraryRepository } from './pgRouteLibraryRepo.js';

const url = process.env.TEST_DATABASE_URL;

const LAT = 45.7578;
const LNG = 4.832;

/** Boucle carrée de 2 km, un point tous les 10 m, décalée de `east` mètres. */
function loop(east = 0): CoordinatePair[] {
  const mLat = 1 / 111_320;
  const mLng = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
  const corners = [[0, 0], [500, 0], [500, 500], [0, 500], [0, 0]];
  const points: CoordinatePair[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [x0, y0] = corners[i - 1];
    const [x1, y1] = corners[i];
    for (let s = 0; s < 50; s++) {
      const t = s / 50;
      points.push([LNG + (x0 + (x1 - x0) * t + east) * mLng, LAT + (y0 + (y1 - y0) * t) * mLat]);
    }
  }
  points.push([LNG + east * mLng, LAT]);
  return points;
}

describe.skipIf(!url)('bibliothèque de parcours PostGIS', () => {
  it('rattrape les sorties, sérialise les créations et publie à 3 personnes', async () => {
    const schema = `route_library_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const { rows: players } = await pool.query<{ id: string }>(
        `INSERT INTO players (username, email, password_hash, account_visibility)
         VALUES ('lea', 'lea@example.com', 'x', 'public'), ('hugo', 'hugo@example.com', 'x', 'public'),
                ('sarah', 'sarah@example.com', 'x', 'private')
         RETURNING id`,
      );
      const insert = async (playerId: string, track: CoordinatePair[], day: number, elevation = 20) => {
        const { rows } = await pool.query<{ id: string }>(
          `INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters,
             duration_seconds, elevation_gain_meters, track)
           VALUES ($1, 'run', $2, $2::timestamptz + interval '12 minutes', 2000, 720, $3,
             ST_SetSRID(ST_GeomFromGeoJSON($4), 4326))
           RETURNING id`,
          [playerId, new Date(Date.UTC(2026, 10, day, 7)), elevation, toLineStringGeoJson(track)],
        );
        return rows[0].id;
      };
      // Sorties enregistrées avant la bibliothèque : Léa deux fois, puis Hugo.
      await insert(players[0].id, loop(), 1, 10);
      await insert(players[0].id, loop(15), 2, 20);
      await insert(players[1].id, loop(-10), 3, 30);

      const repo = new PgRouteLibraryRepository(pool);
      const service = new RouteLibraryService(repo);
      expect(await service.backfill(2)).toEqual({ processed: 3, failed: 0 });
      expect(await service.backfill()).toEqual({ processed: 0, failed: 0 });
      const near = { origin: { longitude: LNG, latitude: LAT }, radiusKm: 2, sport: null } as const;
      expect(await service.listNearby(near)).toEqual([]);

      // Deux sorties simultanées sur un tracé inconnu : un seul parcours créé.
      const elsewhere = loop(5000);
      const twins = [
        { id: await insert(players[0].id, elsewhere, 5), playerId: players[0].id },
        { id: await insert(players[1].id, elsewhere, 5), playerId: players[1].id },
      ];
      const outcomes = await Promise.all(
        twins.map(({ id, playerId }) =>
          service.recordActivity({
            id,
            playerId,
            activityType: 'run',
            startedAt: new Date(),
            coordinates: elsewhere,
            distanceMeters: 2000,
            elevationGainMeters: 0,
            durationSeconds: 720,
          }),
        ),
      );
      expect(outcomes.sort()).toEqual(['created', 'joined']);
      const routes = await pool.query('SELECT count(*)::int AS count FROM library_routes');
      expect(routes.rows[0].count).toBe(2);

      const sarahRun = await insert(players[2].id, loop(25), 4, 40);
      await service.backfill();
      const [route] = await service.listNearby(near);
      expect(route).toMatchObject({
        activityType: 'run',
        isLoop: true,
        playerCount: 3,
        completionCount: 4,
        distanceMeters: 2000,
        elevationGainMeters: 25,
        medianDurationSeconds: 720,
        difficulty: 'easy',
      });
      expect(route.distanceFromOriginMeters).toBeLessThan(5);
      expect(route.coordinates.length).toBeLessThan(20);
      expect(await service.getRoute(route.id)).toMatchObject({ id: route.id, completionCount: 4 });
      expect(await service.listNearby({ ...near, sport: 'bike' })).toEqual([]);
      expect(await repo.findPublished('pas-un-uuid', 3)).toBeNull();

      // Itinéraire importé : publié sans passage, et réimporté sans doublon.
      const imported = {
        importRef: 'osm:relation/31867',
        name: 'Centre-ville – Salouël',
        activityType: 'bike' as const,
        coordinates: loop(5),
        distanceMeters: 2000,
        elevationGainMeters: 35,
      };
      expect(await service.addImportedRoute(imported)).toBe('created');
      expect(await service.addImportedRoute(imported)).toBe('exists');
      const importedRoute = (await service.listNearby(near)).find((item) => item.source === 'imported');
      expect(importedRoute).toMatchObject({
        name: 'Centre-ville – Salouël',
        source: 'imported',
        playerCount: 0,
        completionCount: 0,
        difficulty: 'easy',
      });
      expect((await service.getRoute(importedRoute!.id))?.source).toBe('imported');
      const importedCount = await pool.query(
        `SELECT count(*)::int AS count FROM library_routes WHERE import_ref IS NOT NULL`,
      );
      expect(importedCount.rows[0].count).toBe(1);

      // Rejouer le rattachement d'une sortie ne la compte pas deux fois.
      const replay = await service.recordActivity({
        id: sarahRun,
        playerId: players[2].id,
        activityType: 'run',
        startedAt: new Date(),
        coordinates: loop(25),
        distanceMeters: 2000,
        elevationGainMeters: 40,
        durationSeconds: 720,
      });
      expect(replay).toBe('already-assigned');
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 30_000);
});
