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

/**
 * Boucle carrée de `side` mètres de côté (2 km par défaut), 50 points par côté, décalée de
 * `east` mètres.
 */
function loop(east = 0, side = 500): CoordinatePair[] {
  const corners = [[0, 0], [side, 0], [side, side], [0, side], [0, 0]];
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

async function saveRun(
  app: FastifyInstance,
  session: TestSession,
  coordinates: CoordinatePair[],
  overrides: Partial<{ activityType: string; distanceMeters: number }> = {},
): Promise<string> {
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
      ...overrides,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json().activityId;
}

/** Aller simple vers l'est, un point tous les 10 m. */
function straightLine(lengthMeters: number): CoordinatePair[] {
  return Array.from({ length: Math.floor(lengthMeters / 10) + 1 }, (_, i) => [LNG + i * 10 * M_LNG, LAT]);
}

/**
 * Boucle de 1,2 km dont aucun point n'est à plus de 425 m du départ : un disque de 1 km,
 * décalé de 500 m au plus, la couvre entièrement.
 */
const smallLoop = () => loop(0, 300);

const listUrl = `/api/routes?lat=${LAT}&lng=${LNG}&radiusKm=5`;

async function setTrackPrivacy(
  app: FastifyInstance,
  session: TestSession,
  maskMeters: number,
  visibility: 'owner' | 'followers' = 'owner',
) {
  const response = await app.inject({
    method: 'PUT',
    url: '/api/players/me/track-privacy',
    headers: session.headers,
    payload: { visibility, maskMeters },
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
        mine: false,
        distanceFromOriginMeters: expect.any(Number),
      });
      expect(JSON.stringify(route)).not.toMatch(/runner_|playerId|username/);

      // Départ de Léa, qui a créé le parcours : masqué avec 200 m au moins, donc aucun point
      // visible à moins de 100 m (disque de 200 m décalé de 100 m au plus).
      const visible: CoordinatePair[] = route.trace.flat();
      expect(Math.min(...visible.map((point) => metersBetween(point, [LNG, LAT])))).toBeGreaterThanOrEqual(99);
      expect(route.distanceFromOriginMeters).toBeGreaterThanOrEqual(99);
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
          mine: false,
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
      for (const session of [lea, hugo, sarah]) await saveRun(app, session, smallLoop());
      const [before] = (await app.inject({ url: listUrl, headers: hugo.headers })).json().routes;

      // Un autre joueur cache 1 km : le parcours ne change pas.
      await setTrackPrivacy(app, hugo, 1000);
      expect((await app.inject({ url: listUrl, headers: hugo.headers })).json().routes).toEqual([before]);

      // Léa cache 1 km : sa boucle de 1,2 km disparaît, liste et fiche comprises.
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

describe('publication d\'un parcours par son auteur (HTTP, #203)', () => {
  const publish = (app: FastifyInstance, session: TestSession, payload: object) =>
    app.inject({ method: 'POST', url: '/api/routes', headers: session.headers, payload });
  const publicationOf = async (app: FastifyInstance, session: TestSession, activityId: string) =>
    (await app.inject({ url: `/api/activities/${activityId}`, headers: session.headers })).json().libraryPublication;

  it('montre l\'aperçu, publie tout de suite sans nommer l\'auteur, puis le laisse retirer', async () => {
    const app = await buildTestApp();
    try {
      const [lea, hugo] = [await registerPlayer(app), await registerPlayer(app)];
      const activityId = await saveRun(app, lea, loop());
      expect(await publicationOf(app, lea, activityId)).toEqual({ state: 'available' });

      const preview = await app.inject({ url: `/api/activities/${activityId}/route-preview`, headers: lea.headers });
      expect(preview.statusCode).toBe(200);
      expect(preview.headers['cache-control']).toBe('no-store');
      const { trace } = preview.json();
      expect(trace.length).toBeGreaterThan(0);

      // La sortie d'un autre joueur est introuvable, à l'aperçu comme à la publication.
      expect((await app.inject({ url: `/api/activities/${activityId}/route-preview`, headers: hugo.headers })).statusCode).toBe(404);
      expect((await publish(app, hugo, { activityId, name: 'Pas la mienne' })).statusCode).toBe(404);

      const badName = await publish(app, lea, { activityId, name: 'ab' });
      expect(badName.statusCode).toBe(400);
      expect(badName.json().code).toBe('INVALID_ROUTE_NAME');
      expect((await publish(app, lea, { name: 'Sans sortie' })).statusCode).toBe(400);

      const published = await publish(app, lea, { activityId, name: '  Tour   du parc ' });
      expect(published.statusCode).toBe(201);
      const routeId = published.json().id;

      const [route] = (await app.inject({ url: listUrl, headers: hugo.headers })).json().routes;
      expect(route).toMatchObject({
        id: routeId,
        name: 'Tour du parc',
        source: 'published',
        trace,
        playerCount: 0,
        completionCount: 0,
        mine: false,
      });
      expect(JSON.stringify(route)).not.toContain(lea.playerId);
      expect((await app.inject({ url: `/api/routes/${routeId}`, headers: lea.headers })).json().mine).toBe(true);
      expect(await publicationOf(app, lea, activityId)).toEqual({
        state: 'published',
        routeId,
        name: 'Tour du parc',
        shown: true,
      });

      const twice = await publish(app, lea, { activityId, name: 'Encore' });
      expect(twice.statusCode).toBe(409);
      expect(twice.json()).toMatchObject({ code: 'ROUTE_ALREADY_PUBLISHED', routeId });

      // Seul l'auteur retire son parcours ; pour les autres, il est introuvable.
      expect((await app.inject({ method: 'DELETE', url: `/api/routes/${routeId}`, headers: hugo.headers })).statusCode).toBe(404);
      expect((await app.inject({ method: 'DELETE', url: `/api/routes/${routeId}`, headers: lea.headers })).statusCode).toBe(204);
      expect((await app.inject({ url: `/api/routes/${routeId}`, headers: hugo.headers })).statusCode).toBe(404);
      expect(await publicationOf(app, lea, activityId)).toEqual({ state: 'available' });
    } finally {
      await app.close();
    }
  });

  it('refuse une sortie non éligible ou dont il resterait moins de 200 m visibles', async () => {
    const app = await buildTestApp();
    try {
      const lea = await registerPlayer(app);
      const short = await saveRun(app, lea, loop().slice(0, 40), { distanceMeters: 400 });
      expect(await publicationOf(app, lea, short)).toEqual({ state: 'unavailable' });
      const notEligible = await app.inject({ url: `/api/activities/${short}/route-preview`, headers: lea.headers });
      expect(notEligible.statusCode).toBe(422);
      expect(notEligible.json().code).toBe('ROUTE_NOT_ELIGIBLE');

      await setTrackPrivacy(app, lea, 1000);
      const activityId = await saveRun(app, lea, smallLoop());
      const previewUrl = `/api/activities/${activityId}/route-preview`;

      // Une APK antérieure à #210 ne choisit aucun rayon : rien à changer, le refus le dit.
      const tooShort = await app.inject({ url: previewUrl, headers: lea.headers });
      expect(tooShort.statusCode).toBe(422);
      expect(tooShort.json()).toMatchObject({ code: 'ROUTE_TOO_SHORT_VISIBLE', error: expect.stringContaining('ne peut pas être publiée') });
      const refused = await publish(app, lea, { activityId, name: 'Tour du quartier' });
      expect(refused.statusCode).toBe(422);
      expect(refused.json().code).toBe('ROUTE_TOO_SHORT_VISIBLE');

      // Distance de la carte choisie dans la fenêtre : le refus dit quoi faire.
      const chosen = await app.inject({ url: `${previewUrl}?maskMeters=1000`, headers: lea.headers });
      expect(chosen.statusCode).toBe(422);
      expect(chosen.json()).toEqual({
        code: 'ROUTE_TOO_SHORT_VISIBLE',
        error:
          'Une fois le départ et l’arrivée masqués, il resterait moins de 200 m de tracé visible. Choisis « Aucun » ci-dessus pour publier le tracé entier.',
      });
      const refusedChosen = await publish(app, lea, { activityId, name: 'Tour du quartier', maskMeters: 1000 });
      expect(refusedChosen.json().error).toBe(chosen.json().error);
      expect((await app.inject({ url: `${previewUrl}?maskMeters=0`, headers: lea.headers })).statusCode).toBe(200);

      const unknown = '00000000-0000-4000-8000-000000000000';
      expect((await publish(app, lea, { activityId: unknown, name: 'Inconnue' })).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});


describe('distance masquée à la publication (HTTP, #210, #213)', () => {
  const publish = (app: FastifyInstance, session: TestSession, payload: object) =>
    app.inject({ method: 'POST', url: '/api/routes', headers: session.headers, payload });

  it('publie avec « Aucun » une ligne droite de 1,01 km, tracé entier, que la carte ne change pas', async () => {
    const app = await buildTestApp();
    try {
      const [lea, hugo] = [await registerPlayer(app), await registerPlayer(app)];
      // Le scénario de l'issue : carte montrée aux abonnés, rien de masqué.
      await setTrackPrivacy(app, lea, 0, 'followers');
      const line = straightLine(1010);
      const activityId = await saveRun(app, lea, line, { distanceMeters: 1010 });
      const previewUrl = `/api/activities/${activityId}/route-preview`;

      // Sans rayon choisi (APK antérieure) : la distance de la carte, 200 m au moins, comme sa
      // fenêtre l'annonce, donc aucun point visible à moins de 100 m du départ.
      const legacy = (await app.inject({ url: previewUrl, headers: lea.headers })).json().trace;
      expect(metersBetween(legacy[0][0], line[0])).toBeGreaterThanOrEqual(99);

      const preview = await app.inject({ url: `${previewUrl}?maskMeters=0`, headers: lea.headers });
      expect(preview.statusCode).toBe(200);
      const { trace } = preview.json();
      expect(trace).toHaveLength(1);
      expect(metersBetween(trace[0][0], line[0])).toBeLessThan(0.5);
      expect(metersBetween(trace[0].at(-1), line.at(-1)!)).toBeLessThan(0.5);

      const published = await publish(app, lea, { activityId, name: 'Tout droit', maskMeters: 0 });
      expect(published.statusCode).toBe(201);
      const [route] = (await app.inject({ url: listUrl, headers: hugo.headers })).json().routes;
      expect(route).toMatchObject({ id: published.json().id, trace });

      // La carte change ensuite : le parcours publié en entier le reste.
      await setTrackPrivacy(app, lea, 1000, 'followers');
      expect((await app.inject({ url: listUrl, headers: hugo.headers })).json().routes).toEqual([route]);
    } finally {
      await app.close();
    }
  });

  it('refuse une distance hors de la liste, y compris une valeur vide, ou plus grande que celle de la carte', async () => {
    const app = await buildTestApp();
    try {
      const lea = await registerPlayer(app);
      const activityId = await saveRun(app, lea, loop());
      const previewUrl = `/api/activities/${activityId}/route-preview`;

      // Une chaîne vide convertie en nombre vaudrait 0 : aucun masquage.
      for (const query of ['maskMeters=', 'maskMeters=300', 'maskMeters=abc', 'maskMeters=-50', 'maskMeters=1e3']) {
        const response = await app.inject({ url: `${previewUrl}?${query}`, headers: lea.headers });
        expect(response.statusCode, query).toBe(400);
      }
      // Dans la liste, mais plus grande que la distance de la carte (200 m par défaut) : une
      // APK de #210 propose encore toutes les distances. Le refus donne celle qui s'applique.
      const otherMask = {
        code: 'ROUTE_MASK_CHANGED',
        error:
          'Un parcours publié cache 200 m autour du départ et de l’arrivée (la distance de ta carte, 200 m au moins), ou rien avec « Aucun ». Rouvre la fenêtre de publication, ou mets à jour l’application si elle propose d’autres distances.',
      };
      for (const maskMeters of [500, 1000]) {
        const preview = await app.inject({ url: `${previewUrl}?maskMeters=${maskMeters}`, headers: lea.headers });
        expect(preview.statusCode, String(maskMeters)).toBe(409);
        expect(preview.json()).toEqual(otherMask);
        const refused = await publish(app, lea, { activityId, name: 'Tour du parc', maskMeters });
        expect(refused.statusCode).toBe(409);
        expect(refused.json()).toEqual(otherMask);
      }
      // Plus petite : la publication cache les 200 m de la carte, comme l'aperçu.
      const atCard = (await app.inject({ url: `${previewUrl}?maskMeters=200`, headers: lea.headers })).json();
      for (const maskMeters of [50, 100]) {
        const smaller = await app.inject({ url: `${previewUrl}?maskMeters=${maskMeters}`, headers: lea.headers });
        expect(smaller.statusCode).toBe(200);
        expect(smaller.json()).toEqual(atCard);
      }

      for (const maskMeters of [300, '0', null, -50]) {
        expect((await publish(app, lea, { activityId, name: 'Tour du parc', maskMeters })).statusCode).toBe(400);
      }
      expect((await publish(app, lea, { activityId, name: 'Tour du parc', maskMeters: 200 })).statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });

  it('fait suivre la carte de son auteur à un parcours publié masqué (#213)', async () => {
    const app = await buildTestApp();
    try {
      const [lea, hugo] = [await registerPlayer(app), await registerPlayer(app)];
      // Boucle de 3,2 km : à 500 m masqués, une partie reste visible.
      const coordinates = loop(0, 800);
      const activityId = await saveRun(app, lea, coordinates, { distanceMeters: 3200 });
      const published = await publish(app, lea, { activityId, name: 'Grand tour', maskMeters: 200 });
      expect(published.statusCode).toBe(201);
      const listed = async () => (await app.inject({ url: listUrl, headers: hugo.headers })).json().routes;
      const [atDefault] = await listed();
      expect(atDefault.id).toBe(published.json().id);

      // 500 m : la zone cachée grandit avec la carte, sans republier.
      await setTrackPrivacy(app, lea, 500);
      const [atFiveHundred] = await listed();
      expect(atFiveHundred.trace).not.toEqual(atDefault.trace);
      const closest = Math.min(
        ...atFiveHundred.trace.flat().map((point: CoordinatePair) => metersBetween(point, coordinates[0])),
      );
      expect(closest).toBeGreaterThanOrEqual(249);

      // 50 m : les 200 m des parcours communautaires, donc le premier tracé.
      await setTrackPrivacy(app, lea, 50, 'followers');
      expect((await listed())[0].trace).toEqual(atDefault.trace);
    } finally {
      await app.close();
    }
  });
});
