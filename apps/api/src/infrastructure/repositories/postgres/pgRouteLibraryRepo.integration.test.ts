import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../../../core/entities/activity.js';
import type { FounderMask } from '../../../core/ports/routeLibraryRepository.js';
import { metersBetween, RouteLibraryService } from '../../../core/services/routeLibrary.js';
import {
  libraryRouteTrace,
  MASK_GEOMETRY_VERSION,
  MASK_OFFSET_RATIO,
  MASK_RADIUS_RATIO,
} from '../../../core/services/trackPrivacy.js';
import { toLineStringGeoJson } from './pgActivityRepo.js';
import { PgAdminRepository } from './pgAdminRepo.js';
import { LIBRARY_ROUTE_ASSIGN_LOCK, PgRouteLibraryRepository } from './pgRouteLibraryRepo.js';

const url = process.env.TEST_DATABASE_URL;

const LAT = 45.7578;
const LNG = 4.832;

/**
 * Boucle carrée de `side` mètres de côté (2 km par défaut), 50 points par côté, décalée de
 * `east` mètres.
 */
function loop(east = 0, side = 500): CoordinatePair[] {
  const mLat = 1 / 111_320;
  const mLng = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
  const corners = [[0, 0], [side, 0], [side, side], [0, side], [0, 0]];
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
      // Départ de Léa, qui a créé le parcours : masqué (200 m, aucun point visible à moins de
      // 100 m), et la distance part du départ visible.
      expect(route.distanceFromOriginMeters).toBeGreaterThanOrEqual(99);
      expect(Math.min(...route.trace.flat().map((point) => metersBetween(point, [LNG, LAT])))).toBeGreaterThanOrEqual(99);
      expect(route.trace.flat().length).toBeLessThan(30);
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
      expect(importedRoute!.distanceFromOriginMeters).toBeLessThan(10);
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

  it('calcule le tracé public des parcours existants et suit le rayon de leur auteur (#120)', async () => {
    const schema = `route_library_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const seed = '8c1d7a0e-3f4b-4c2a-9d6e-5b7a1c3e9f20';
      const { rows: players } = await pool.query<{ id: string }>(
        `INSERT INTO players (username, email, password_hash, track_mask_seed)
         VALUES ('lea', 'lea@example.com', 'x', $1), ('hugo', 'hugo@example.com', 'x', DEFAULT),
                ('sarah', 'sarah@example.com', 'x', DEFAULT)
         RETURNING id`,
        [seed],
      );
      const lea = players[0].id;

      // Parcours d'avant #120, sans tracé public ni auteur, créé avec le passage de Léa. Boucle
      // de 1,2 km : aucun point à plus de 425 m du départ, qu'un disque de 1 km couvre.
      const smallLoop = (east = 0) => loop(east, 300);
      const created = new Date(Date.UTC(2026, 10, 1, 7));
      const { rows: [community] } = await pool.query<{ id: string }>(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS track)
         INSERT INTO library_routes (activity_type, track, start_point, end_point, is_loop, distance_meters,
           median_duration_seconds, player_count, completion_count, created_at)
         SELECT 'run', track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, true, 2000,
                720, 3, 3, $2
           FROM line
         RETURNING id`,
        [toLineStringGeoJson(smallLoop()), created],
      );
      for (const [index, player] of players.entries()) {
        const { rows: [activity] } = await pool.query<{ id: string }>(
          `INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters,
             duration_seconds, track)
           VALUES ($1, 'run', $2, $2::timestamptz + interval '12 minutes', 2000, 720,
             ST_SetSRID(ST_GeomFromGeoJSON($3), 4326))
           RETURNING id`,
          [player.id, created, toLineStringGeoJson(smallLoop(index * 10))],
        );
        await pool.query(
          'INSERT INTO library_route_completions (activity_id, route_id, created_at) VALUES ($1, $2, $3)',
          [activity.id, community.id, new Date(created.getTime() + index * 86_400_000)],
        );
      }
      // Parcours d'avant #120 dont la sortie fondatrice a disparu : auteur introuvable.
      const { rows: [orphan] } = await pool.query<{ id: string }>(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS track)
         INSERT INTO library_routes (activity_type, track, start_point, end_point, is_loop, distance_meters,
           player_count, completion_count)
         SELECT 'run', track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, true, 2000, 3, 3
           FROM line
         RETURNING id`,
        [toLineStringGeoJson(loop(3000))],
      );
      // Itinéraire importé par une API antérieure, lui aussi sans tracé public.
      await pool.query(
        `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS track)
         INSERT INTO library_routes (activity_type, name, import_ref, track, start_point, end_point, is_loop)
         SELECT 'run', 'Importé', 'osm:relation/1', track, ST_StartPoint(track)::geography,
                ST_EndPoint(track)::geography, true
           FROM line`,
        [toLineStringGeoJson(loop(5))],
      );

      const migration = new URL('../../../../../../database/migrations/039_bibliotheque_masquee.sql', import.meta.url);
      await pool.query(await readFile(migration, 'utf8'));
      await pool.query(await readFile(migration, 'utf8'));

      const repo = new PgRouteLibraryRepository(pool);
      const service = new RouteLibraryService(repo);
      const near = { origin: { longitude: LNG, latitude: LAT }, radiusKm: 2, sport: null } as const;
      const sources = async () => (await service.listNearby(near)).map((route) => route.source).sort();
      // Avant le démarrage de la nouvelle API, rien n'est montré.
      expect(await sources()).toEqual([]);
      expect(await service.getRoute(community.id)).toBeNull();

      // Démarrage : auteur retrouvé par le premier rattachement, importé rendu entier.
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 2, failures: [] });
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
      const founders = await pool.query<{
        id: string;
        founder_id: string | null;
        public_mask_meters: number | null;
        public_mask_version: number | null;
      }>(
        `SELECT id, founder_id, public_mask_meters, public_mask_version
           FROM library_routes WHERE import_ref IS NULL ORDER BY created_at`,
      );
      expect(founders.rows).toEqual([
        { id: community.id, founder_id: lea, public_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION },
        // Auteur introuvable : rayon minimal, et jamais recalculé ensuite.
        { id: orphan.id, founder_id: null, public_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION },
      ]);
      expect(await sources()).toEqual(['community', 'imported']);
      const shown = (await service.listNearby(near)).find((route) => route.id === community.id)!;
      const expected = libraryRouteTrace(smallLoop(), { maskMeters: 200, seed });
      expect(shown.trace).toHaveLength(expected.length);
      expect(metersBetween(shown.trace[0][0], expected[0][0])).toBeLessThan(1);
      // Disque de 200 m décalé de 100 m au plus : aucun point visible à moins de 100 m.
      expect(Math.min(...shown.trace.flat().map((point) => metersBetween(point, [LNG, LAT])))).toBeGreaterThanOrEqual(99);

      // Le rayon de recherche et la distance se mesurent depuis le départ visible.
      const visibleStart = shown.distanceFromOriginMeters;
      expect(visibleStart).toBeCloseTo(metersBetween(expected[0][0], [LNG, LAT]), -1);
      const within = (radiusMeters: number) =>
        repo.findNearby({ origin: near.origin, radiusMeters, sports: ['run'], minPlayers: 3, sort: 'nearest', limit: 10 });
      expect((await within(visibleStart - 5)).map((route) => route.id)).not.toContain(community.id);
      expect((await within(visibleStart + 5)).map((route) => route.id)).toContain(community.id);

      // Léa cache 1 km : au démarrage suivant, sa boucle de 1,2 km n'est plus montrée.
      await pool.query('UPDATE players SET track_mask_meters = 1000 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(players[1].id)).toEqual({ refreshed: 0, failures: [] });
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 1, failures: [] });
      expect(await sources()).toEqual(['imported']);
      expect(await service.getRoute(community.id)).toBeNull();

      // Retour à 200 m : même graine, même tracé.
      await pool.query('UPDATE players SET track_mask_meters = 200 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 1, failures: [] });
      expect((await service.listNearby(near)).find((route) => route.id === community.id)).toEqual(shown);

      // Tracé calculé avec d'anciennes proportions (#210) : recalculé une seule fois, en restant
      // montré jusque-là.
      await pool.query('UPDATE library_routes SET public_mask_version = 1 WHERE id = $1', [community.id]);
      expect(await service.getRoute(community.id)).not.toBeNull();
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 1, failures: [] });
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
      expect((await service.listNearby(near)).find((route) => route.id === community.id)).toEqual(shown);

      // Un parcours créé avec l'ancien rayon pendant le changement de réglage : le recalcul
      // attend la fin du rattachement (même verrou) et le voit.
      const holder = await pool.connect();
      let racing: { id: string };
      try {
        await holder.query('BEGIN');
        await holder.query(`SELECT pg_advisory_xact_lock(${LIBRARY_ROUTE_ASSIGN_LOCK})`);
        await pool.query('UPDATE players SET track_mask_meters = 500 WHERE id = $1', [lea]);
        const pending = service.refreshPublicTraces(lea);
        for (let attempt = 0; attempt < 50; attempt++) {
          const { rows: [waiting] } = await pool.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
          );
          if (waiting.count > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        ({ rows: [racing] } = await holder.query<{ id: string }>(
          `WITH line AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS track)
           INSERT INTO library_routes (activity_type, track, start_point, end_point, is_loop, founder_id,
             public_track, public_start, public_mask_meters, player_count, completion_count)
           SELECT 'run', track, ST_StartPoint(track)::geography, ST_EndPoint(track)::geography, true, $2,
                  ST_Multi(track), ST_StartPoint(track)::geography, 200, 3, 3
             FROM line
           RETURNING id`,
          [toLineStringGeoJson(loop(6000)), lea],
        ));
        await holder.query('COMMIT');
        expect((await pending).refreshed).toBe(2);
      } finally {
        holder.release();
      }
      const { rows: [raced] } = await pool.query('SELECT public_mask_meters FROM library_routes WHERE id = $1', [
        racing.id,
      ]);
      expect(raced.public_mask_meters).toBe(500);

      // Compte supprimé : le parcours garde son tracé public, plus jamais recalculé.
      await pool.query('DELETE FROM library_route_completions WHERE route_id = $1', [community.id]);
      await pool.query('DELETE FROM activities WHERE player_id = $1', [lea]);
      await pool.query('DELETE FROM players WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 30_000);

  it('publie la sortie d\'un auteur hors rattachement, la cache s\'il est sanctionné et la retire (#203)', async () => {
    const schema = `route_library_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: url });
    const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema},public` });
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);
      await pool.query(await readFile(new URL('../../../../../../database/init.sql', import.meta.url), 'utf8'));
      const migration = new URL('../../../../../../database/migrations/040_parcours_publies.sql', import.meta.url);
      await pool.query(await readFile(migration, 'utf8'));
      await pool.query(await readFile(migration, 'utf8'));

      const { rows: players } = await pool.query<{ id: string }>(
        `INSERT INTO players (username, email, password_hash, role)
         VALUES ('lea', 'lea@example.com', 'x', 'player'), ('hugo', 'hugo@example.com', 'x', 'player'),
                ('chef', 'chef@example.com', 'x', 'admin')
         RETURNING id`,
      );
      const [lea, hugo, chef] = players.map((player) => player.id);
      const founderOf = async (playerId: string) => {
        const { rows: [row] } = await pool.query<{ track_mask_meters: FounderMask['maskMeters']; track_mask_seed: string }>(
          'SELECT track_mask_meters, track_mask_seed FROM players WHERE id = $1',
          [playerId],
        );
        return { maskMeters: row.track_mask_meters, seed: row.track_mask_seed };
      };
      const outing = async (playerId: string, east = 0) => {
        const coordinates = loop(east);
        const startedAt = new Date(Date.UTC(2026, 11, 1, 7));
        const { rows: [activity] } = await pool.query<{ id: string }>(
          `INSERT INTO activities (player_id, activity_type, started_at, ended_at, distance_meters,
             duration_seconds, elevation_gain_meters, track)
           VALUES ($1, 'run', $2, $2::timestamptz + interval '12 minutes', 2000, 720, 20,
             ST_SetSRID(ST_GeomFromGeoJSON($3), 4326))
           RETURNING id`,
          [playerId, startedAt, toLineStringGeoJson(coordinates)],
        );
        return {
          id: activity.id,
          playerId,
          activityType: 'run' as const,
          startedAt,
          coordinates,
          distanceMeters: 2000,
          elevationGainMeters: 20,
          durationSeconds: 720,
        };
      };

      const repo = new PgRouteLibraryRepository(pool);
      const service = new RouteLibraryService(repo);
      const near = { origin: { longitude: LNG, latitude: LAT }, radiusKm: 2, sport: null } as const;
      const sortie = await outing(lea);
      const published = await service.publish(sortie, 'Tour du parc', await founderOf(lea));
      expect(published).toEqual({ status: 'published', routeId: expect.any(String) });
      const routeId = published.status === 'published' ? published.routeId : '';
      expect(await service.publish(sortie, 'Encore', await founderOf(lea))).toEqual({
        status: 'already-published',
        routeId,
      });

      // Publié sans attendre trois personnes, sans compteur. Sans rayon choisi (APK antérieure à
      // #210) : la distance des parcours communautaires, ici les 200 m de la carte de Léa, donc
      // aucun point visible à moins de 100 m.
      const [route] = await service.listNearby(near);
      expect(route).toMatchObject({
        id: routeId,
        name: 'Tour du parc',
        source: 'published',
        publisherId: lea,
        playerCount: 0,
        completionCount: 0,
        // Mesures arrondies (100 m, 10 m, 5 min) : la sortie de 12 min donne 10 min.
        distanceMeters: 2000,
        elevationGainMeters: 20,
        medianDurationSeconds: 600,
      });
      const visible = route.trace.flat();
      expect(Math.min(...visible.map((point) => metersBetween(point, [LNG, LAT])))).toBeGreaterThanOrEqual(99);
      expect(await repo.findPublication(sortie.id)).toEqual({ routeId, name: 'Tour du parc', shown: true });
      const stored = () =>
        pool
          .query<{ publish_mask_meters: number | null; public_mask_version: number | null }>(
            'SELECT publish_mask_meters, public_mask_version FROM library_routes WHERE id = $1',
            [routeId],
          )
          .then(({ rows }) => rows[0]);
      expect(await stored()).toEqual({ publish_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION });

      // Aucune sortie ne s'y rattache : celle de Hugo, sur le même tracé, crée son propre parcours.
      expect(await service.recordActivity(await outing(hugo, 10))).toBe('created');
      expect((await service.getRoute(routeId))?.completionCount).toBe(0);

      // Auteur sanctionné : caché, puis montré à la levée.
      await pool.query(`UPDATE players SET account_status = 'banned' WHERE id = $1`, [lea]);
      expect(await service.listNearby(near)).toEqual([]);
      expect(await service.getRoute(routeId)).toBeNull();
      await pool.query(`UPDATE players SET account_status = 'active' WHERE id = $1`, [lea]);
      expect(await service.getRoute(routeId)).not.toBeNull();

      // Changement de rayon de la carte : le parcours publié le suit, comme ses parcours
      // communautaires (#213) ; à 50 m, il revient aux 200 m des parcours communautaires, donc
      // au même tracé. À 1 km, le centre du disque est décalé de 250 à 500 m selon la graine de
      // Léa, tirée au hasard : la boucle de 2 km disparaît le plus souvent, mais un morceau peut
      // dépasser du disque (environ une graine sur cinq). Seule garantie : rien de visible à
      // moins de R moins le décalage maximal, soit 500 m du départ.
      await pool.query('UPDATE players SET track_mask_meters = 1000 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 1, failures: [] });
      expect(await stored()).toEqual({ publish_mask_meters: 1000, public_mask_version: MASK_GEOMETRY_VERSION });
      const atOneKilometer = (await service.getRoute(routeId))?.trace.flat() ?? [];
      const nearestAtOneKilometer = Math.min(
        Infinity,
        ...atOneKilometer.map((point) => metersBetween(point, [LNG, LAT])),
      );
      expect(nearestAtOneKilometer).toBeGreaterThanOrEqual((MASK_RADIUS_RATIO - MASK_OFFSET_RATIO) * 1000 - 1);
      await pool.query('UPDATE players SET track_mask_meters = 50 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 1, failures: [] });
      expect(await stored()).toEqual({ publish_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION });
      expect((await service.getRoute(routeId))?.trace).toEqual(route.trace);
      await pool.query('UPDATE players SET track_mask_meters = 200 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 0, failures: [] });

      // Parcours publié avec une autre distance que celle de la carte (#210, avant #213) : le
      // démarrage le recalcule une fois avec la distance des parcours communautaires.
      await pool.query(
        'UPDATE library_routes SET publish_mask_meters = 500, public_mask_meters = 500 WHERE id = $1',
        [routeId],
      );
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 1, failures: [] });
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
      expect(await stored()).toEqual({ publish_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION });
      expect((await service.getRoute(routeId))?.trace).toEqual(route.trace);

      // Parcours publié avant #210 : la migration 041, rejouée, reprend le rayon de son tracé
      // public, et l'API le recalcule une fois avec les nouvelles proportions.
      await pool.query(
        'UPDATE library_routes SET publish_mask_meters = NULL, public_mask_version = NULL WHERE id = $1',
        [routeId],
      );
      const migration041 = new URL('../../../../../../database/migrations/041_masquage_proportionne.sql', import.meta.url);
      await pool.query(await readFile(migration041, 'utf8'));
      await pool.query(await readFile(migration041, 'utf8'));
      expect(await stored()).toEqual({ publish_mask_meters: 200, public_mask_version: null });
      expect(await service.getRoute(routeId)).not.toBeNull();
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 1, failures: [] });
      expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
      expect(await stored()).toEqual({ publish_mask_meters: 200, public_mask_version: MASK_GEOMETRY_VERSION });
      expect((await service.getRoute(routeId))?.trace).toEqual(route.trace);

      // Publié avec « Aucun » : tracé entier, départ compris, que la carte ne change pas, et
      // retrait par l'auteur seulement. Une autre distance que celle de la carte est refusée.
      const secondOuting = await outing(lea, 3000);
      expect(await service.publish(secondOuting, 'Deuxième boucle', await founderOf(lea), 500)).toEqual({
        status: 'mask-changed',
        maskMeters: 200,
      });
      const second = await service.publish(secondOuting, 'Deuxième boucle', await founderOf(lea), 0);
      const secondId = second.status === 'published' ? second.routeId : '';
      const secondRoute = await service.getRoute(secondId);
      expect(secondRoute?.trace).toHaveLength(1);
      expect(metersBetween(secondRoute!.trace[0][0], secondOuting.coordinates[0])).toBeLessThan(0.5);
      await pool.query('UPDATE players SET track_mask_meters = 500 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 1, failures: [] });
      expect((await service.getRoute(secondId))?.trace).toEqual(secondRoute?.trace);
      await pool.query('UPDATE players SET track_mask_meters = 200 WHERE id = $1', [lea]);
      expect(await service.refreshPublicTraces(lea)).toEqual({ refreshed: 1, failures: [] });
      expect(await service.removePublishedRoute(secondId, hugo)).toBe(false);
      expect(await service.removePublishedRoute(secondId, lea)).toBe(true);
      expect(await service.getRoute(secondId)).toBeNull();

      // Retrait par l'administration, inscrit au journal. Une suspension échue ne cache plus
      // rien : l'administration lit la même règle que les joueurs.
      const adminRepo = new PgAdminRepository(pool);
      await pool.query(
        `UPDATE players SET account_status = 'suspended', suspended_until = now() - interval '1 hour' WHERE id = $1`,
        [lea],
      );
      expect(await service.getRoute(routeId)).not.toBeNull();
      expect(await adminRepo.listPublishedRoutes(10)).toEqual([
        expect.objectContaining({
          id: routeId,
          name: 'Tour du parc',
          shown: true,
          publisher: { id: lea, username: 'lea', accountStatus: 'suspended', restricted: false },
        }),
      ]);
      await pool.query(`UPDATE players SET suspended_until = now() + interval '1 hour' WHERE id = $1`, [lea]);
      expect(await service.getRoute(routeId)).toBeNull();
      expect((await adminRepo.listPublishedRoutes(10))[0]?.publisher.restricted).toBe(true);
      await pool.query(`UPDATE players SET account_status = 'active', suspended_until = NULL WHERE id = $1`, [lea]);
      expect(await adminRepo.removePublishedRoute(routeId, chef)).toBe(true);
      expect(await adminRepo.removePublishedRoute(routeId, chef)).toBe(false);
      const [log] = await adminRepo.listAuditLogs(1);
      expect(log).toMatchObject({
        action: 'route.removed',
        targetType: 'route',
        targetId: routeId,
        details: { name: 'Tour du parc', publisherId: lea },
      });

      // Compte supprimé : ses parcours publiés partent avec lui.
      const third = await service.publish(await outing(lea, 6000), 'Troisième boucle', await founderOf(lea));
      const thirdId = third.status === 'published' ? third.routeId : '';
      await pool.query('DELETE FROM players WHERE id = $1', [lea]);
      const { rowCount } = await pool.query('SELECT 1 FROM library_routes WHERE id = $1', [thirdId]);
      expect(rowCount).toBe(0);
    } finally {
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  }, 30_000);
});
