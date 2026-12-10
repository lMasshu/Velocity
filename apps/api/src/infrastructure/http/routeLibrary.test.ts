import { describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { CoordinatePair } from '../../core/entities/activity.js';
import { metersBetween } from '../../core/services/routeLibrary.js';
import { InMemoryRouteLibraryRepository } from '../repositories/inMemory/inMemoryRouteLibraryRepo.js';
import { buildTestApp, registerPlayer, type TestSession } from '../../test/testApp.js';

const LAT = 45.7578;
const LNG = 4.832;
const M_LAT = 1 / 111_320;
const M_LNG = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));

/** Boucle carrée de 2 km, un point tous les 10 m, décalée de `east` mètres. */
function loop(east = 0): CoordinatePair[] {
  const corners = [[0, 0], [500, 0], [500, 500], [0, 500], [0, 0]];
  const points: CoordinatePair[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [x0, y0] = corners[i - 1];
    const [x1, y1] = corners[i];
    for (let s = 0; s < 50; s++) {
      const t = s / 50;
      points.push([LNG + (x0 + (x1 - x0) * t + east) * M_LNG, LAT + (y0 + (y1 - y0) * t) * M_LAT]);
    }
  }
  points.push([LNG + east * M_LNG, LAT]);
  return points;
}

async function saveRun(app: FastifyInstance, session: TestSession, coordinates: CoordinatePair[]) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/activities',
    headers: session.headers,
    payload: {
      activityType: 'run',
      startedAt: '2026-12-01T07:00:00.000Z',
      endedAt: '2026-12-01T07:12:00.000Z',
      durationSeconds: 720,
      distanceMeters: 2000,
      elevationGainMeters: 25,
      coordinates,
    },
  });
  expect(response.statusCode).toBe(201);
}

const listUrl = `/api/routes?lat=${LAT}&lng=${LNG}&radiusKm=5`;

async function setTrackPrivacy(app: FastifyInstance, session: TestSession, maskMeters: number) {
  const response = await app.inject({
    method: 'PUT',
    url: '/api/players/me/track-privacy',
    headers: session.headers,
    payload: { visibility: 'owner', maskMeters },
  });
  expect(response.statusCode).toBe(200);
}

describe('bibliothèque de parcours (HTTP)', () => {
  it('publie la boucle faite par 3 joueurs, sans nommer personne', async () => {
    const app = await buildTestApp();
    try {
      const [lea, hugo, sarah] = [await registerPlayer(app), await registerPlayer(app), await registerPlayer(app)];
      await saveRun(app, lea, loop());
      await saveRun(app, lea, loop(10));
      await saveRun(app, hugo, loop(-15));
      expect((await app.inject({ url: listUrl, headers: lea.headers })).json()).toEqual({ routes: [] });

      // Compte privé : compté, jamais nommé.
      const hidden = await app.inject({
        method: 'PUT',
        url: '/api/players/me/visibility',
        headers: sarah.headers,
        payload: { accountVisibility: 'private' },
      });
      expect(hidden.statusCode).toBe(200);
      await saveRun(app, sarah, loop(20));

      const list = await app.inject({ url: listUrl, headers: lea.headers });
      expect(list.statusCode).toBe(200);
      const [route] = list.json().routes;
      expect(route).toEqual({
        id: expect.any(String),
        activityType: 'run',
        name: null,
        source: 'community',
        trace: expect.any(Array),
        coordinates: expect.any(Array),
        distanceMeters: 2000,
        elevationGainMeters: 25,
        medianDurationSeconds: 720,
        isLoop: true,
        playerCount: 3,
        completionCount: 4,
        difficulty: 'easy',
        distanceFromOriginMeters: expect.any(Number),
      });
      expect(JSON.stringify(route)).not.toMatch(/runner_|playerId|username/);

      // Départ de Léa, qui a créé le parcours : masqué, 200 m au moins.
      const visible: CoordinatePair[] = route.trace.flat();
      expect(Math.min(...visible.map((point) => metersBetween(point, [LNG, LAT])))).toBeGreaterThanOrEqual(199);
      expect(route.distanceFromOriginMeters).toBeGreaterThanOrEqual(199);
      // Un client antérieur ne lit que `coordinates` : le plus long morceau visible.
      expect(route.trace).toContainEqual(route.coordinates);

      const detail = await app.inject({ url: `/api/routes/${route.id}`, headers: hugo.headers });
      expect(detail.statusCode).toBe(200);
      const { distanceFromOriginMeters: _distance, ...published } = route;
      expect(detail.json()).toEqual(published);

      expect((await app.inject({ url: `${listUrl}&sport=bike`, headers: lea.headers })).json().routes).toEqual([]);
    } finally {
      await app.close();
    }
  });

  it('expose un itinéraire importé, nommé et publié sans aucun joueur', async () => {
    const repo = new InMemoryRouteLibraryRepository();
    await repo.saveImportedRoute({
      importRef: 'osm:relation/31867',
      name: 'Centre-ville – Salouël',
      activityType: 'bike',
      coordinates: loop(),
      distanceMeters: 2000,
      elevationGainMeters: 35,
      isLoop: true,
    });
    const app = await buildTestApp({ routeLibraryRepo: repo });
    try {
      const lea = await registerPlayer(app);
      const list = await app.inject({ url: listUrl, headers: lea.headers });
      expect(list.statusCode).toBe(200);
      expect(list.json().routes).toEqual([
        {
          id: expect.any(String),
          activityType: 'bike',
          name: 'Centre-ville – Salouël',
          source: 'imported',
          trace: [loop()],
          coordinates: loop(),
          distanceMeters: 2000,
          elevationGainMeters: 35,
          medianDurationSeconds: 0,
          isLoop: true,
          playerCount: 0,
          completionCount: 0,
          difficulty: 'easy',
          distanceFromOriginMeters: expect.any(Number),
        },
      ]);
    } finally {
      await app.close();
    }
  });

  it('suit le réglage de la carte du joueur qui a créé le parcours, pas celui des autres', async () => {
    const app = await buildTestApp();
    try {
      const [lea, hugo, sarah] = [await registerPlayer(app), await registerPlayer(app), await registerPlayer(app)];
      for (const session of [lea, hugo, sarah]) await saveRun(app, session, loop());
      const [before] = (await app.inject({ url: listUrl, headers: hugo.headers })).json().routes;

      // Un autre joueur cache 1 km : le parcours ne change pas.
      await setTrackPrivacy(app, hugo, 1000);
      expect((await app.inject({ url: listUrl, headers: hugo.headers })).json().routes).toEqual([before]);

      // Léa cache 1 km : sa boucle de 2 km disparaît, liste et fiche comprises.
      await setTrackPrivacy(app, lea, 1000);
      expect((await app.inject({ url: listUrl, headers: hugo.headers })).json().routes).toEqual([]);
      expect((await app.inject({ url: `/api/routes/${before.id}`, headers: hugo.headers })).statusCode).toBe(404);

      // Retour à 200 m : même graine, même tracé qu'avant.
      await setTrackPrivacy(app, lea, 200);
      expect((await app.inject({ url: listUrl, headers: hugo.headers })).json().routes).toEqual([before]);
    } finally {
      await app.close();
    }
  });

  it('enregistre le réglage même si le recalcul des parcours échoue', async () => {
    class FailingRepo extends InMemoryRouteLibraryRepository {
      override async refreshPublicTraces(): Promise<never> {
        throw new Error('base indisponible');
      }
    }
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = await buildTestApp({ routeLibraryRepo: new FailingRepo() });
    try {
      const lea = await registerPlayer(app);
      const response = await app.inject({
        method: 'PUT',
        url: '/api/players/me/track-privacy',
        headers: lea.headers,
        payload: { visibility: 'followers', maskMeters: 500 },
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ trackVisibility: 'followers', trackMaskMeters: 500 });
      expect(logged).toHaveBeenCalledWith(
        'Recalcul des tracés publics de la bibliothèque impossible',
        new Error('base indisponible'),
      );
    } finally {
      logged.mockRestore();
      await app.close();
    }
  });

  it('trie la liste par proximité (par défaut) ou par longueur', async () => {
    const repo = new InMemoryRouteLibraryRepository();
    const save = (importRef: string, east: number, distanceMeters: number) =>
      repo.saveImportedRoute({
        importRef,
        name: importRef,
        activityType: 'run',
        coordinates: loop(east),
        distanceMeters,
        elevationGainMeters: 10,
        isLoop: true,
      });
    await save('proche-long', 0, 8000);
    await save('loin-court', 1500, 3000);
    const app = await buildTestApp({ routeLibraryRepo: repo });
    try {
      const lea = await registerPlayer(app);
      const names = async (sort: string) =>
        (await app.inject({ url: `${listUrl}${sort}`, headers: lea.headers }))
          .json()
          .routes.map((route: { name: string }) => route.name);
      expect(await names('')).toEqual(['proche-long', 'loin-court']);
      expect(await names('&sort=nearest')).toEqual(['proche-long', 'loin-court']);
      expect(await names('&sort=shortest')).toEqual(['loin-court', 'proche-long']);
      expect(await names('&sort=longest')).toEqual(['proche-long', 'loin-court']);
    } finally {
      await app.close();
    }
  });

  it('refuse une requête invalide et masque les parcours non publiés', async () => {
    const app = await buildTestApp();
    try {
      const lea = await registerPlayer(app);
      expect((await app.inject({ url: listUrl })).statusCode).toBe(401);
      for (const query of [
        'lat=91&lng=4',
        'lat=45&lng=4&radiusKm=7',
        'lat=45&lng=4&sport=swim',
        'lat=45&lng=4&sort=random',
        'lng=4',
      ]) {
        expect((await app.inject({ url: `/api/routes?${query}`, headers: lea.headers })).statusCode).toBe(400);
      }
      expect((await app.inject({ url: '/api/routes/pas-un-uuid', headers: lea.headers })).statusCode).toBe(404);
      expect(
        (await app.inject({ url: '/api/routes/7d0f3c1e-1b2a-4c5d-8e9f-0a1b2c3d4e5f', headers: lea.headers }))
          .statusCode,
      ).toBe(404);
    } finally {
      await app.close();
    }
  });
});
