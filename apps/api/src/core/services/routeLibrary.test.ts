import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ActivityType, CoordinatePair } from '../entities/activity.js';
import type { RouteActivity, RouteLibraryRepository } from '../ports/routeLibraryRepository.js';
import { InMemoryRouteLibraryRepository } from '../../infrastructure/repositories/inMemory/inMemoryRouteLibraryRepo.js';
import {
  chooseRoute,
  hausdorffMeters,
  isLoop,
  isRouteEligible,
  ROUTE_MAX_POINTS,
  routeDifficulty,
  RouteLibraryService,
  simplifyTrack,
  trackLengthMeters,
} from './routeLibrary.js';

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
    expect(route.distanceFromOriginMeters).toBeLessThan(5);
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
    // Le tracé importé est allégé comme celui d'un parcours communautaire.
    expect(route.coordinates.length).toBeLessThan(10);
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
    };
    expect(await new RouteLibraryService(repo).backfill(2)).toEqual({ processed: 4, failed: 1 });
    expect(assigned).toEqual(['p0', 'p1', 'p3', 'p4']);
  });
});
