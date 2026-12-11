import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ActivityType, CoordinatePair } from '../entities/activity.js';
import type { RouteActivity, RouteLibraryRepository } from '../ports/routeLibraryRepository.js';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemoryRouteLibraryRepository } from '../../infrastructure/repositories/inMemory/inMemoryRouteLibraryRepo.js';
import {
  chooseRoute,
  hausdorffMeters,
  isLoop,
  isPublishMaskAllowed,
  isRouteEligible,
  metersBetween,
  normalizeRouteName,
  publicRouteTrace,
  publishedRouteMeasures,
  publishMaskMeters,
  ROUTE_MAX_POINTS,
  ROUTE_NAME_MAX_LENGTH,
  ROUTE_PUBLISH_MAX_PER_PLAYER,
  routeDifficulty,
  RouteLibraryService,
  simplifyTrack,
  trackLengthMeters,
} from './routeLibrary.js';
import {
  LIBRARY_MIN_MASK_METERS,
  MASK_GEOMETRY_VERSION,
  MASK_OFFSET_RATIO,
  MASK_RADIUS_RATIO,
  maskDiscs,
} from './trackPrivacy.js';

// Lyon, place Bellecour.
const ORIGIN = { longitude: 4.832, latitude: 45.7578 };
const METERS_PER_DEGREE = 111_320;

/** Point décalé de (est, nord) mètres depuis `from`. */
function offset([lng, lat]: CoordinatePair, east: number, north: number): CoordinatePair {
  return [
    lng + east / (METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180)),
    lat + north / METERS_PER_DEGREE,
  ];
}

/** Tracé passant par les sommets donnés (en mètres depuis l'origine), un point tous les 10 m. */
function track(vertices: [number, number][], shift: [number, number] = [0, 0]): CoordinatePair[] {
  const origin: CoordinatePair = [ORIGIN.longitude, ORIGIN.latitude];
  const points: CoordinatePair[] = [];
  for (let i = 1; i < vertices.length; i++) {
    const [x0, y0] = vertices[i - 1];
    const [x1, y1] = vertices[i];
    const steps = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 10));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      points.push(offset(origin, x0 + (x1 - x0) * t + shift[0], y0 + (y1 - y0) * t + shift[1]));
    }
  }
  const [x, y] = vertices[vertices.length - 1];
  points.push(offset(origin, x + shift[0], y + shift[1]));
  return points;
}

/** Boucle carrée de 2 km autour du point de départ. */
const SQUARE: [number, number][] = [[0, 0], [500, 0], [500, 500], [0, 500], [0, 0]];
/** Aller simple de 2 km vers l'est. */
const LINE: [number, number][] = [[0, 0], [2000, 0]];
/**
 * Boucle carrée de 1,2 km dont aucun point n'est à plus de 425 m du départ : un disque de
 * 1 km, décalé de 500 m au plus, la couvre entièrement.
 */
const SMALL_SQUARE: [number, number][] = [[0, 0], [300, 0], [300, 300], [0, 300], [0, 0]];
/** Plus petite distance entre le départ et un point visible : R moins le décalage maximal. */
const nearestVisible = (maskMeters: number) => (MASK_RADIUS_RATIO - MASK_OFFSET_RATIO) * maskMeters;

function outing(
  playerId: string,
  coordinates: CoordinatePair[],
  activityType: ActivityType = 'run',
): RouteActivity {
  return {
    id: randomUUID(),
    playerId,
    activityType,
    startedAt: new Date('2026-12-01T07:00:00Z'),
    coordinates,
    distanceMeters: Math.round(trackLengthMeters(coordinates)),
    elevationGainMeters: 30,
    durationSeconds: 720,
  };
}

const NEAR = { origin: ORIGIN, radiusKm: 5, sport: null } as const;

describe('géométrie des parcours', () => {
  it('mesure un tracé et reconnaît une boucle', () => {
    expect(trackLengthMeters(track(SQUARE))).toBeCloseTo(2000, -1);
    expect(isLoop(track(SQUARE))).toBe(true);
    expect(isLoop(track(LINE))).toBe(false);
  });

  it('la distance de Hausdorff suit le plus grand écart, quel que soit le sens', () => {
    const square = track(SQUARE);
    expect(hausdorffMeters(square, track(SQUARE, [30, 0]))).toBeCloseTo(30, 0);
    expect(hausdorffMeters(square, [...square].reverse())).toBeLessThan(1);
    // Détour de 300 m vers le nord sur le côté sud.
    const detour = track([[0, 0], [250, 0], [250, -300], [260, -300], [260, 0], [500, 0], [500, 500], [0, 500], [0, 0]]);
    expect(hausdorffMeters(square, detour)).toBeCloseTo(300, -1);
  });

  it('allège un tracé sans le déformer', () => {
    const square = track(SQUARE);
    const simplified = simplifyTrack(square);
    expect(simplified.length).toBeLessThan(10);
    expect(hausdorffMeters(square, simplified)).toBeLessThan(5);
  });

  it('garde au plus ROUTE_MAX_POINTS points', () => {
    const zigzag = track(Array.from(
      { length: ROUTE_MAX_POINTS + 1 },
      (_, i) => [i * 20, (i % 2) * 40] as [number, number],
    ));
    expect(simplifyTrack(zigzag).length).toBeLessThanOrEqual(ROUTE_MAX_POINTS);
  });

  it('borne les mesures de distance sur une longue boucle sans perdre sa forme', () => {
    const circle = Array.from({ length: 100_000 }, (_, i) => {
      const angle = (2 * Math.PI * i) / 99_999;
      return offset([ORIGIN.longitude, ORIGIN.latitude], 10_000 * Math.cos(angle), 10_000 * Math.sin(angle));
    });
    const { hypot } = Math;
    let distanceChecks = 0;
    vi.stubGlobal('Math', Object.create(Math, {
      hypot: {
        value: (x: number, y: number) => {
          distanceChecks++;
          return hypot(x, y);
        },
      },
    }));
    let simplified: CoordinatePair[];
    try {
      simplified = simplifyTrack(circle);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(distanceChecks).toBeLessThanOrEqual(600_000);
    expect(simplified.length).toBeLessThanOrEqual(ROUTE_MAX_POINTS);
    expect(simplified[0]).toBe(circle[0]);
    expect(simplified.at(-1)).toBe(circle.at(-1));
    expect(hausdorffMeters(circle, simplified)).toBeLessThan(30);
  });
});

describe('rattachement', () => {
  it('écarte la natation, les sorties trop courtes et celles sans tracé', () => {
    expect(isRouteEligible(outing('p', track(SQUARE)))).toBe(true);
    expect(isRouteEligible(outing('p', track(SQUARE), 'swim'))).toBe(false);
    expect(isRouteEligible(outing('p', track([[0, 0], [400, 0]])))).toBe(false);
    expect(isRouteEligible({ ...outing('p', track(SQUARE)), coordinates: [] })).toBe(false);
  });

  it('choisit le parcours le plus proche dans la tolérance de forme et de distance', () => {
    const activity = outing('p', track(SQUARE, [10, 0]));
    const candidate = (id: string, coordinates: CoordinatePair[], distanceMeters = 2000) => ({
      id,
      coordinates,
      distanceMeters,
    });
    expect(
      chooseRoute(activity, [candidate('loin', track(SQUARE, [80, 0])), candidate('proche', track(SQUARE))]),
    ).toBe('proche');
    expect(chooseRoute(activity, [candidate('décalé', track(SQUARE, [150, 0]))])).toBeNull();
    expect(chooseRoute(activity, [candidate('plus long', track(SQUARE), 3000)])).toBeNull();
  });
});

describe('difficulté', () => {
  it.each([
    ['run', 5000, 20, 'easy'],
    ['run', 10_000, 300, 'medium'],
    ['run', 15_000, 400, 'hard'],
    ['walk', 4000, 0, 'easy'],
    ['hike', 12_000, 900, 'hard'],
    ['bike', 30_000, 100, 'easy'],
    ['bike', 50_000, 800, 'medium'],
    ['mtb', 30_000, 600, 'medium'],
    ['cross-country-ski', 12_000, 100, 'medium'],
  ] as const)('%s, %d m et %d m D+ : %s', (sport, distance, climb, expected) => {
    expect(routeDifficulty(sport, distance, climb)).toBe(expected);
  });
});

describe('RouteLibraryService', () => {
  it('publie un parcours dès 3 personnes différentes, sans le montrer avant', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    expect(await service.recordActivity(outing('léa', track(SQUARE)))).toBe('created');
    expect(await service.recordActivity(outing('hugo', track(SQUARE, [20, -15])))).toBe('joined');
    expect(await service.listNearby(NEAR)).toEqual([]);

    expect(await service.recordActivity(outing('sarah', [...track(SQUARE, [-10, 25])].reverse()))).toBe(
      'joined',
    );
    const [route] = await service.listNearby(NEAR);
    expect(route).toMatchObject({
      activityType: 'run',
      isLoop: true,
      playerCount: 3,
      completionCount: 3,
      difficulty: 'easy',
      elevationGainMeters: 30,
      medianDurationSeconds: 720,
    });
    // Mesurée depuis le départ visible : le vrai départ est masqué.
    expect(route.distanceFromOriginMeters).toBeGreaterThanOrEqual(nearestVisible(LIBRARY_MIN_MASK_METERS));
    expect(await service.getRoute(route.id)).toMatchObject({ id: route.id, playerCount: 3 });
  });

  it('les passages répétés d’une même personne ne publient pas sa boucle', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    for (let i = 0; i < 5; i++) await service.recordActivity(outing('léa', track(SQUARE)));
    expect(await service.listNearby(NEAR)).toEqual([]);

    await service.recordActivity(outing('hugo', track(SQUARE)));
    await service.recordActivity(outing('sarah', track(SQUARE)));
    const [route] = await service.listNearby(NEAR);
    expect(route).toMatchObject({ playerCount: 3, completionCount: 7 });
  });

  it('rattache une sortie une seule fois', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    const activity = outing('léa', track(SQUARE));
    expect(await service.recordActivity(activity)).toBe('created');
    expect(await service.recordActivity(activity)).toBe('already-assigned');
  });

  it('sépare les sports, les tracés différents et filtre par sport et par rayon', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    for (const player of ['a', 'b', 'c']) {
      await service.recordActivity(outing(player, track(SQUARE)));
      await service.recordActivity(outing(player, track(SQUARE), 'bike'));
      await service.recordActivity(outing(player, track(LINE)));
      await service.recordActivity(outing(player, track(SQUARE, [8000, 0])));
    }
    const all = await service.listNearby(NEAR);
    expect(all.map((route) => [route.activityType, route.isLoop])).toEqual(
      expect.arrayContaining([['run', true], ['bike', true], ['run', false]]),
    );
    expect(all).toHaveLength(3);
    expect(await service.listNearby({ ...NEAR, sport: 'bike' })).toHaveLength(1);
    expect(await service.listNearby({ ...NEAR, sport: 'hike' })).toEqual([]);
    expect(await service.listNearby({ ...NEAR, radiusKm: 10 })).toHaveLength(4);
  });

  it('trie avant la limite : proximité, longueur ou fréquentation', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    // Itinéraire importé de 2,5 km au départ même, sans passage.
    await service.addImportedRoute({
      importRef: 'osm:relation/1',
      name: 'Importé',
      activityType: 'run',
      coordinates: track(SQUARE),
      distanceMeters: 2500,
      elevationGainMeters: 10,
    });
    // Aller simple de 2 km à 1 km du départ, fait par 3 personnes, et boucle de 4 km à
    // 2 km du départ, faite par 3 personnes deux fois chacune.
    const BIG: [number, number][] = [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]];
    for (const player of ['a', 'b', 'c']) {
      await service.recordActivity(outing(player, track(LINE, [0, 1000])));
      await service.recordActivity(outing(player, track(BIG, [2000, 0])));
      await service.recordActivity(outing(player, track(BIG, [2000, 0])));
    }
    const order = async (sort?: 'nearest' | 'shortest' | 'longest' | 'popular') =>
      (await service.listNearby({ ...NEAR, sort })).map((route) =>
        route.name ?? `${route.isLoop ? 'boucle' : 'aller'} ${route.playerCount}/${route.completionCount}`,
      );
    expect(await order()).toEqual(['Importé', 'aller 3/3', 'boucle 3/6']);
    expect(await order('shortest')).toEqual(['aller 3/3', 'Importé', 'boucle 3/6']);
    expect(await order('longest')).toEqual(['boucle 3/6', 'Importé', 'aller 3/3']);
    expect(await order('popular')).toEqual(['boucle 3/6', 'aller 3/3', 'Importé']);
  });

  it('ignore les sorties non éligibles', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    expect(await service.recordActivity(outing('léa', track(SQUARE), 'swim'))).toBe('ineligible');
  });

  it('publie tout de suite un itinéraire importé, sans passage, et une seule fois', async () => {
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository());
    const imported = {
      importRef: 'osm:relation/31867',
      name: 'Centre-ville – Salouël',
      activityType: 'bike' as const,
      coordinates: track(SQUARE),
      distanceMeters: 2000,
      elevationGainMeters: 35,
    };
    expect(await service.addImportedRoute(imported)).toBe('created');
    expect(await service.addImportedRoute(imported)).toBe('exists');

    const [route] = await service.listNearby({ ...NEAR, sport: 'bike' });
    expect(route).toMatchObject({
      name: 'Centre-ville – Salouël',
      source: 'imported',
      playerCount: 0,
      completionCount: 0,
      distanceMeters: 2000,
      elevationGainMeters: 35,
      difficulty: 'easy',
    });
    // Le tracé importé est allégé comme celui d'un parcours communautaire, mais entier.
    expect(route.trace).toHaveLength(1);
    expect(route.trace[0].length).toBeLessThan(10);
    expect(route.distanceFromOriginMeters).toBeLessThan(5);
    expect((await service.getRoute(route.id))?.source).toBe('imported');
  });

  it('le rattrapage parcourt toutes les pages et passe une sortie en échec', async () => {
    const pending = Array.from({ length: 5 }, (_, i) => ({
      ...outing(`p${i}`, track(SQUARE)),
      startedAt: new Date(Date.UTC(2026, 0, i + 1)),
    }));
    const assigned: string[] = [];
    const repo: RouteLibraryRepository = {
      async assignActivity({ activity }) {
        if (activity.playerId === 'p2') throw new Error('tracé invalide');
        assigned.push(activity.playerId);
        return 'created';
      },
      async findNearby() {
        return [];
      },
      async findPublished() {
        return null;
      },
      async saveImportedRoute() {
        return 'created';
      },
      async findUnassignedActivities(_sports, _min, after, limit) {
        const start = after ? pending.findIndex((a) => a.id === after.id) + 1 : 0;
        return pending.slice(start, start + limit);
      },
      async refreshPublicTraces() {
        return { refreshed: 0, failures: [] };
      },
      async completeLegacyRoutes() {},
      async publishRoute() {
        return { status: 'limit-reached' };
      },
      async findPublication() {
        return null;
      },
      async removePublishedRoute() {
        return false;
      },
    };
    expect(await new RouteLibraryService(repo).backfill(2)).toEqual({ processed: 4, failed: 1 });
    expect(assigned).toEqual(['p0', 'p1', 'p3', 'p4']);
  });
});

describe('RouteLibraryService : tracé public (#120)', () => {
  const ORIGIN_POINT: CoordinatePair = [ORIGIN.longitude, ORIGIN.latitude];
  /** Aller simple de 6 km vers l'est : assez long pour garder un tracé visible à 1 km masqué. */
  const LONG_LINE: [number, number][] = [[0, 0], [6000, 0]];

  async function setup() {
    const players = new InMemoryPlayerRepository();
    const create = async (username: string) =>
      (await players.create({ username, email: `${username}@test.dev`, passwordHash: 'x', auth0Sub: null })).id;
    const service = new RouteLibraryService(new InMemoryRouteLibraryRepository(players));
    const [author, second, third] = [await create('auteur'), await create('second'), await create('troisieme')];
    /** Parcours publié : créé par l'auteur, puis suivi par deux autres joueurs. */
    const publish = async (vertices: [number, number][]) => {
      for (const player of [author, second, third]) await service.recordActivity(outing(player, track(vertices)));
    };
    return { players, service, author, publish };
  }

  /** Plus petite distance entre un point du tracé public et `point`, en mètres. */
  const closestTo = (trace: CoordinatePair[][], point: CoordinatePair) =>
    Math.min(...trace.flat().map((visible) => metersBetween(visible, point)));

  it('masque le départ et l\'arrivée avec les disques de la carte de l\'auteur', async () => {
    const { players, service, author, publish } = await setup();
    const { trackPrivacy } = await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 500 });
    await publish(LONG_LINE);

    const [route] = await service.listNearby({ ...NEAR, radiusKm: 10 });
    const end = track(LONG_LINE).at(-1)!;
    expect(closestTo(route.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearestVisible(500) - 1);
    expect(closestTo(route.trace, end)).toBeGreaterThanOrEqual(nearestVisible(500) - 1);
    // Chaque morceau est coupé sur le bord d'un des disques que voient ses abonnés.
    const discs = maskDiscs([ORIGIN_POINT, end], trackPrivacy!);
    for (const piece of route.trace) {
      const gaps = discs.map((disc) => Math.abs(metersBetween(piece[0], disc.center) - disc.radiusMeters));
      expect(Math.min(...gaps)).toBeLessThan(2);
    }
    expect(route.distanceFromOriginMeters).toBeGreaterThanOrEqual(nearestVisible(500) - 1);
  });

  it.each([0, 50] as const)(
    'masque 200 m au moins, même quand l\'auteur ne cache que %d m à ses abonnés',
    async (maskMeters) => {
      const { players, service, author, publish } = await setup();
      const { trackPrivacy } = await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters });
      await publish(LONG_LINE);

      const [route] = await service.listNearby(NEAR);
      expect(closestTo(route.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearestVisible(LIBRARY_MIN_MASK_METERS) - 1);
      // Coupé sur les disques de 200 m, pas sur ceux de sa carte.
      const discs = maskDiscs([ORIGIN_POINT, track(LONG_LINE).at(-1)!], {
        seed: trackPrivacy!.seed,
        maskMeters: LIBRARY_MIN_MASK_METERS,
      });
      for (const piece of route.trace) {
        const gaps = discs.map((disc) => Math.abs(metersBetween(piece[0], disc.center) - disc.radiusMeters));
        expect(Math.min(...gaps)).toBeLessThan(2);
      }
    },
  );

  it('ne liste ni n\'ouvre un parcours dont il reste moins de 200 m visibles', async () => {
    const { players, service, author, publish } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 1000 });
    await publish(SMALL_SQUARE);

    expect(await service.listNearby(NEAR)).toEqual([]);
  });

  it('suit le changement de rayon de l\'auteur, et seulement ses parcours', async () => {
    const { players, service, author, publish } = await setup();
    await publish(LONG_LINE);
    const [before] = await service.listNearby({ ...NEAR, radiusKm: 10 });
    // 200 m par défaut : de 100 à 300 m cachés depuis le départ.
    expect(closestTo(before.trace, ORIGIN_POINT)).toBeLessThan(1.5 * LIBRARY_MIN_MASK_METERS + 1);

    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 1000 });
    expect(await service.refreshPublicTraces('autre-joueur')).toEqual({ refreshed: 0, failures: [] });
    expect(await service.refreshPublicTraces(author)).toEqual({ refreshed: 1, failures: [] });

    const [after] = await service.listNearby({ ...NEAR, radiusKm: 10 });
    expect(after.id).toBe(before.id);
    expect(closestTo(after.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearestVisible(1000) - 1);
    // À jour : rien à recalculer au prochain démarrage.
    expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
  });

  it('passe de 100 à 0 m sans recalcul : le rayon appliqué reste 200 m', async () => {
    const { players, service, author, publish } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 100 });
    await publish(LONG_LINE);

    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 0 });
    expect(await service.refreshPublicTraces(author)).toEqual({ refreshed: 0, failures: [] });
  });

  it('compte un calcul en échec sans arrêter les autres parcours', async () => {
    const players = new InMemoryPlayerRepository();
    const repo = new InMemoryRouteLibraryRepository(players);
    const service = new RouteLibraryService(repo);
    const author = (await players.create({ username: 'auteur', email: 'a@test.dev', passwordHash: 'x', auth0Sub: null })).id;
    await service.recordActivity(outing(author, track(LONG_LINE)));
    await service.recordActivity(outing(author, track(SQUARE, [9000, 0])));
    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 500 });

    let calls = 0;
    const result = await repo.refreshPublicTraces({
      minMaskMeters: LIBRARY_MIN_MASK_METERS,
      founderId: author,
      batchSize: 100,
      maskVersion: MASK_GEOMETRY_VERSION,
      compute: () => {
        calls += 1;
        if (calls === 1) throw new Error('tracé invalide');
        return { pieces: [], maskMeters: 500, maskVersion: MASK_GEOMETRY_VERSION };
      },
    });
    expect(result.refreshed).toBe(1);
    expect(result.failures).toEqual([{ routeId: expect.any(String), error: new Error('tracé invalide') }]);
    // Le parcours en échec reste périmé : le recalcul suivant le reprend.
    expect((await service.refreshPublicTraces(author)).refreshed).toBe(1);
  });

  it('recalcule une seule fois un tracé calculé avec les anciennes proportions (#210)', async () => {
    const players = new InMemoryPlayerRepository();
    const repo = new InMemoryRouteLibraryRepository(players);
    const service = new RouteLibraryService(repo);
    const author = (await players.create({ username: 'auteur', email: 'a@test.dev', passwordHash: 'x', auth0Sub: null })).id;
    await service.recordActivity(outing(author, track(LONG_LINE)));
    // Tracé enregistré par une API antérieure : rayon à jour, version 1.
    await repo.refreshPublicTraces({
      minMaskMeters: LIBRARY_MIN_MASK_METERS,
      maskVersion: MASK_GEOMETRY_VERSION - 1,
      founderId: null,
      batchSize: 100,
      compute: (route) => ({ ...publicRouteTrace(route.coordinates, route.founder), maskVersion: MASK_GEOMETRY_VERSION - 1 }),
    });

    expect(await service.refreshPublicTraces()).toEqual({ refreshed: 1, failures: [] });
    expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
  });
});

describe('nom d\'un parcours publié (#203)', () => {
  it('retire les espaces superflus et borne la longueur en caractères', () => {
    expect(normalizeRouteName('  Boucle   des\tétangs \n')).toBe('Boucle des étangs');
    expect(normalizeRouteName('ab')).toBeNull();
    expect(normalizeRouteName('   a b   ')).toBe('a b');
    expect(normalizeRouteName('x'.repeat(ROUTE_NAME_MAX_LENGTH))).toHaveLength(ROUTE_NAME_MAX_LENGTH);
    expect(normalizeRouteName('x'.repeat(ROUTE_NAME_MAX_LENGTH + 1))).toBeNull();
    // Un émoji compte pour un caractère, pas pour ses deux unités UTF-16.
    const sprint = `Tour ${'🏃'.repeat(ROUTE_NAME_MAX_LENGTH - 5)}`;
    expect(normalizeRouteName(sprint)).toBe(sprint);
    expect(normalizeRouteName(`${sprint}🏃`)).toBeNull();
  });

  it('exige une lettre ou un chiffre et garde les émojis composés', () => {
    expect(normalizeRouteName('🏃🏃🏃')).toBeNull();
    expect(normalizeRouteName('---')).toBeNull();
    expect(normalizeRouteName('10 km')).toBe('10 km');
    // U+200D compose la famille : c'est le seul caractère de format permis.
    const family = 'Famille \u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(normalizeRouteName(family)).toBe(family);
  });

  it('refuse les caractères de contrôle et les marques de sens d\'écriture', () => {
    expect(normalizeRouteName('Boucle\u0000nulle')).toBeNull();
    expect(normalizeRouteName('Boucle \u202Esnetsé\u202C')).toBeNull();
    expect(normalizeRouteName('Boucle \u2066isolée\u2069')).toBeNull();
  });

  it('refuse les caractères invisibles, qui afficheraient un nom vide', () => {
    expect(normalizeRouteName('\u200B\u200B\u200B')).toBeNull();
    expect(normalizeRouteName('Bou\u200Bcle')).toBeNull();
    expect(normalizeRouteName('Boucle\u2060')).toBeNull();
    // U+FEFF compte comme une espace en JavaScript : retiré ou réduit, jamais invisible.
    expect(normalizeRouteName('\uFEFFBou\uFEFFcle')).toBe('Bou cle');
    expect(normalizeRouteName('Boucle \u061Cnord')).toBeNull();
    expect(normalizeRouteName('Boucle\u{E0041}')).toBeNull();
    expect(normalizeRouteName('Bou\u00ADcle')).toBeNull();
  });
});

describe('mesures d\'un parcours publié (#203)', () => {
  it('arrondit distance, dénivelé et durée, que le fil des abonnés montre à l\'unité', () => {
    expect(publishedRouteMeasures({ distanceMeters: 7342, elevationGainMeters: 38, durationSeconds: 2487 })).toEqual({
      distanceMeters: 7300,
      elevationGainMeters: 40,
      durationSeconds: 2400,
    });
    expect(publishedRouteMeasures({ distanceMeters: 1049.6, elevationGainMeters: 4, durationSeconds: 100 })).toEqual({
      distanceMeters: 1000,
      elevationGainMeters: 0,
      // Une durée n'est jamais 0 : la fiche afficherait un tiret.
      durationSeconds: 300,
    });
  });
});

describe('RouteLibraryService : publication par l\'auteur (#203)', () => {
  const ORIGIN_POINT: CoordinatePair = [ORIGIN.longitude, ORIGIN.latitude];
  const LONG_LINE: [number, number][] = [[0, 0], [6000, 0]];

  async function setup(players = new InMemoryPlayerRepository()) {
    const create = async (username: string) =>
      (await players.create({ username, email: `${username}@test.dev`, passwordHash: 'x', auth0Sub: null })).id;
    const author = await create('auteur');
    const other = await create('voisin');
    return { players, author, other, create };
  }

  const serviceFor = (players: Pick<InMemoryPlayerRepository, 'findById'>) =>
    new RouteLibraryService(new InMemoryRouteLibraryRepository(players));

  /** Réglage de la carte de l'auteur, que la route HTTP lit avant de publier. */
  const privacyOf = async (players: Pick<InMemoryPlayerRepository, 'findById'>, id: string) =>
    (await players.findById(id))!.trackPrivacy!;

  /** Plus petite distance entre un point du tracé public et `point`, en mètres. */
  const closestTo = (trace: CoordinatePair[][], point: CoordinatePair) =>
    Math.min(...trace.flat().map((visible) => metersBetween(visible, point)));

  it('publie tout de suite, sous son nom et sans compteur ; sans rayon choisi (APK antérieure), 200 m au moins', async () => {
    const { players, author } = await setup();
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));

    const outcome = await service.publish(sortie, '  Le long du Rhône ', await privacyOf(players, author));
    expect(outcome).toEqual({ status: 'published', routeId: expect.any(String) });
    const [route] = await service.listNearby({ ...NEAR, radiusKm: 10 });
    expect(route).toMatchObject({
      name: 'Le long du Rhône',
      source: 'published',
      publisherId: author,
      playerCount: 0,
      completionCount: 0,
      // Mesures arrondies, jamais celles de la sortie à l'unité.
      distanceMeters: Math.round(sortie.distanceMeters / 100) * 100,
      elevationGainMeters: 30,
      medianDurationSeconds: 600,
    });
    expect(route.distanceMeters).not.toBe(sortie.distanceMeters);
    const nearest = nearestVisible(LIBRARY_MIN_MASK_METERS) - 1;
    expect(closestTo(route.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearest);
    expect(closestTo(route.trace, sortie.coordinates.at(-1)!)).toBeGreaterThanOrEqual(nearest);
    expect(await service.getRoute(route.id)).toMatchObject({ id: route.id, source: 'published' });
  });

  it('montre à l\'aperçu exactement le tracé publié', async () => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 500 });
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const privacy = (await players.findById(author))!.trackPrivacy!;

    const preview = await service.previewPublication(sortie, privacy);
    expect(preview.status).toBe('ready');
    await service.publish(sortie, 'Aperçu fidèle', privacy);
    const [route] = await service.listNearby({ ...NEAR, radiusKm: 10 });
    expect(preview).toEqual({ status: 'ready', trace: route.trace });
  });

  it.each([
    [0, 200],
    [100, 200],
    [200, 200],
    [500, 500],
    [1000, 1000],
  ] as const)('masque une publication comme les parcours communautaires : carte à %d m, %d m (#213)', async (map, expected) => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: map });
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const privacy = await privacyOf(players, author);

    expect(publishMaskMeters(false, privacy)).toBe(expected);
    expect(publishMaskMeters(true, privacy)).toBe(0);
    const preview = await service.previewPublication(sortie, privacy, expected);
    expect(preview.status).toBe('ready');
    await service.publish(sortie, 'Même zone', privacy, expected);
    const [route] = await service.listNearby({ ...NEAR, radiusKm: 20 });
    expect(preview).toEqual({ status: 'ready', trace: route.trace });
    expect(closestTo(route.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearestVisible(expected) - 1);
    expect(closestTo(route.trace, ORIGIN_POINT)).toBeLessThanOrEqual(1.5 * expected + 1);
  });

  it('refuse une distance plus grande que celle des parcours communautaires, sans rien publier (#213)', async () => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 100 });
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const privacy = await privacyOf(players, author);

    // Une APK de #210 propose encore toutes les distances : plus grande, elle cacherait plus
    // que la publication, qui ne la remplace donc pas.
    for (const maskMeters of [500, 1000] as const) {
      expect(isPublishMaskAllowed(maskMeters, privacy)).toBe(false);
      expect(await service.previewPublication(sortie, privacy, maskMeters)).toEqual({
        status: 'mask-changed',
        maskMeters: 200,
      });
      expect(await service.publish(sortie, 'Autre zone', privacy, maskMeters)).toEqual({
        status: 'mask-changed',
        maskMeters: 200,
      });
    }
    expect(await service.listNearby({ ...NEAR, radiusKm: 20 })).toEqual([]);
    expect(
      ([0, 50, 100, 200, undefined] as const).map((maskMeters) => isPublishMaskAllowed(maskMeters, privacy)),
    ).toEqual([true, true, true, true, true]);
  });

  it('applique la distance des parcours communautaires à une distance plus petite (#213)', async () => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 50 });
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const privacy = await privacyOf(players, author);

    // Une APK de #210 présélectionne la carte (50 m) : l'aperçu et la publication en cachent 200.
    const expected = await service.previewPublication(sortie, privacy, 200);
    expect(expected.status).toBe('ready');
    for (const maskMeters of [50, 100] as const) {
      expect(await service.previewPublication(sortie, privacy, maskMeters)).toEqual(expected);
    }
    const published = await service.publish(sortie, 'Le long du Rhône', privacy, 50);
    expect(published.status).toBe('published');
    const [route] = await service.listNearby({ ...NEAR, radiusKm: 20 });
    expect(expected.status === 'ready' && route.trace).toEqual(expected.status === 'ready' && expected.trace);
  });

  it('publie avec « Aucun » une ligne droite de 1,01 km, tracé entier, même avec une carte à 200 m (#210)', async () => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'followers', maskMeters: 200 });
    const service = serviceFor(players);
    const sortie = outing(author, track([[0, 0], [1010, 0]]));

    expect(await service.publish(sortie, 'Tout droit', await privacyOf(players, author), 0)).toEqual({
      status: 'published',
      routeId: expect.any(String),
    });
    const [route] = await service.listNearby(NEAR);
    expect(route.trace).toHaveLength(1);
    expect(closestTo(route.trace, ORIGIN_POINT)).toBeLessThan(0.5);
    expect(closestTo(route.trace, sortie.coordinates.at(-1)!)).toBeLessThan(0.5);
    expect(trackLengthMeters(route.trace[0])).toBeCloseTo(1010, -1);
  });

  it('dit à l\'auteur si sa sortie est publiable, publiée ou non', async () => {
    const { players, author } = await setup();
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const tooShort = outing(author, track([[0, 0], [600, 0]]));
    const swim = outing(author, track(LONG_LINE), 'swim');
    const privacy = await privacyOf(players, author);

    expect(await service.publicationOf(sortie)).toEqual({ state: 'available' });
    expect(await service.publicationOf(tooShort)).toEqual({ state: 'unavailable' });
    expect(await service.publicationOf(swim)).toEqual({ state: 'unavailable' });
    expect(await service.publish(tooShort, 'Trop court', privacy)).toEqual({ status: 'not-eligible' });

    const outcome = await service.publish(sortie, 'Ligne droite', privacy);
    const routeId = outcome.status === 'published' ? outcome.routeId : '';
    expect(await service.publicationOf(sortie)).toEqual({ state: 'published', routeId, name: 'Ligne droite', shown: true });
    // Une seule publication par sortie.
    expect(await service.publish(sortie, 'Deuxième fois', privacy)).toEqual({ status: 'already-published', routeId });
    expect(await service.previewPublication(sortie, privacy)).toEqual({
      status: 'already-published',
      routeId,
    });
  });

  it('refuse un nom invalide et une sortie dont il resterait moins de 200 m visibles', async () => {
    const { players, author } = await setup();
    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 1000 });
    const service = serviceFor(players);
    const loop = outing(author, track(SMALL_SQUARE));
    const privacy = (await players.findById(author))!.trackPrivacy!;

    expect(await service.publish(loop, 'a', privacy)).toEqual({ status: 'invalid-name' });
    expect(await service.previewPublication(loop, privacy)).toEqual({ status: 'too-short' });
    expect(await service.publish(loop, 'Tour du quartier', privacy)).toEqual({ status: 'too-short' });
    expect(await service.publish(loop, 'Tour du quartier', privacy, 1000)).toEqual({ status: 'too-short' });
    expect(await service.listNearby(NEAR)).toEqual([]);

    // « Aucun », seule autre option de la fenêtre, laisse publier la même sortie.
    expect((await service.previewPublication(loop, privacy, 0)).status).toBe('ready');
    expect((await service.publish(loop, 'Tour du quartier', privacy, 0)).status).toBe('published');
  });

  it('ne rattache aucune sortie à un parcours publié', async () => {
    const { players, author, other } = await setup();
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    await service.recordActivity(sortie);
    await service.publish(sortie, 'Parcours partagé', await privacyOf(players, author));

    expect(await service.recordActivity(outing(other, track(LONG_LINE)))).toBe('joined');
    const published = (await service.listNearby({ ...NEAR, radiusKm: 10 })).find((route) => route.source === 'published');
    expect(published).toMatchObject({ playerCount: 0, completionCount: 0 });
  });

  it(`limite chaque joueur à ${ROUTE_PUBLISH_MAX_PER_PLAYER} parcours publiés`, async () => {
    const { players, author, other } = await setup();
    const service = serviceFor(players);
    const privacy = await privacyOf(players, author);
    for (let i = 0; i < ROUTE_PUBLISH_MAX_PER_PLAYER; i++) {
      expect((await service.publish(outing(author, track(LONG_LINE)), `Parcours ${i}`, privacy)).status).toBe(
        'published',
      );
    }
    expect(await service.publish(outing(author, track(LONG_LINE)), 'Un de trop', privacy)).toEqual({
      status: 'limit-reached',
    });
    // Le plafond est propre à chaque auteur.
    const neighbour = await privacyOf(players, other);
    expect((await service.publish(outing(other, track(LONG_LINE)), 'Celui du voisin', neighbour)).status).toBe(
      'published',
    );
  });

  it('retire le parcours pour son auteur seulement', async () => {
    const { players, author, other } = await setup();
    const service = serviceFor(players);
    const sortie = outing(author, track(LONG_LINE));
    const outcome = await service.publish(sortie, 'À retirer', await privacyOf(players, author));
    const routeId = outcome.status === 'published' ? outcome.routeId : '';

    expect(await service.removePublishedRoute(routeId, other)).toBe(false);
    expect(await service.getRoute(routeId)).not.toBeNull();
    expect(await service.removePublishedRoute(routeId, author)).toBe(true);
    expect(await service.getRoute(routeId)).toBeNull();
    expect(await service.publicationOf(sortie)).toEqual({ state: 'available' });
  });

  it('cache le parcours d\'un auteur sanctionné, qui réapparaît à la levée', async () => {
    const { players, author } = await setup();
    let banned = false;
    const moderated = {
      findById: async (id: string) => {
        const player = await players.findById(id);
        return player && banned && id === author ? { ...player, accountStatus: 'banned' as const } : player;
      },
    };
    const service = serviceFor(moderated);
    const outcome = await service.publish(
      outing(author, track(LONG_LINE)),
      'Parcours modéré',
      await privacyOf(players, author),
    );
    const routeId = outcome.status === 'published' ? outcome.routeId : '';

    banned = true;
    expect(await service.listNearby({ ...NEAR, radiusKm: 10 })).toEqual([]);
    expect(await service.getRoute(routeId)).toBeNull();
    banned = false;
    expect(await service.getRoute(routeId)).not.toBeNull();
  });

  it('suit la carte de son auteur comme ses parcours communautaires, sauf publié en entier (#213)', async () => {
    const { players, author } = await setup();
    const service = serviceFor(players);
    const privacy = await privacyOf(players, author);
    const masked = await service.publish(outing(author, track(LONG_LINE)), 'Zone commune', privacy, 200);
    const entire = await service.publish(outing(author, track(LONG_LINE)), 'Tracé entier', privacy, 0);
    const routeOf = async (outcome: typeof masked) =>
      (await service.getRoute(outcome.status === 'published' ? outcome.routeId : ''))!;
    const entireBefore = await routeOf(entire);

    await players.updateTrackPrivacy(author, { visibility: 'owner', maskMeters: 1000 });
    expect(await service.refreshPublicTraces(author)).toEqual({ refreshed: 1, failures: [] });
    expect(await service.refreshPublicTraces()).toEqual({ refreshed: 0, failures: [] });
    const maskedAfter = await routeOf(masked);
    expect(closestTo(maskedAfter.trace, ORIGIN_POINT)).toBeGreaterThanOrEqual(nearestVisible(1000) - 1);
    expect((await routeOf(entire)).trace).toEqual(entireBefore.trace);
  });
});
