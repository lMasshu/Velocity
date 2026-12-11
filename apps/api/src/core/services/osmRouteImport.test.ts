import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../entities/activity.js';
import {
  elevationGainMeters,
  osmSport,
  overpassQuery,
  parseOsmRoutes,
  routeGpx,
} from './osmRouteImport.js';

const ORIGIN = { latitude: 49.8941, longitude: 2.2958 };
const AREA = { origin: ORIGIN, radiusMeters: 25_000 };

/** Way droit de `lon` à `lon + span`, un point tous les `span / 10`. */
function way(lat: number, lon: number, span: number) {
  return {
    type: 'way',
    role: '',
    geometry: Array.from({ length: 11 }, (_, index) => ({ lat, lon: lon + (span * index) / 10 })),
  };
}

const relation = (id: number, tags: Record<string, string>, members: unknown[] = [way(ORIGIN.latitude, 2.3, 0.02)]) => ({
  type: 'relation',
  id,
  tags,
  members,
});

describe('itinéraires OpenStreetMap', () => {
  it('interroge Overpass autour du point avec la géométrie des relations', () => {
    const query = overpassQuery(ORIGIN, 100_000);
    expect(query).toContain('around:100000,49.8941,2.2958');
    expect(query).toContain('out geom;');
  });

  it('déduit le sport des tags, y compris le VTT', () => {
    expect(osmSport({ route: 'hiking' })).toBe('hike');
    expect(osmSport({ route: 'foot' })).toBe('walk');
    expect(osmSport({ route: 'bicycle' })).toBe('bike');
    expect(osmSport({ route: 'bicycle', mtb: 'yes' })).toBe('mtb');
    expect(osmSport({ route: 'bicycle', 'mtb:scale': '2' })).toBe('mtb');
    expect(osmSport({ route: 'mtb' })).toBe('mtb');
    expect(osmSport({ route: 'railway' })).toBeNull();
    expect(osmSport(undefined)).toBeNull();
  });

  it('met les tronçons bout à bout, même dans le désordre et à l’envers', () => {
    const first = way(ORIGIN.latitude, 2.3, 0.02);
    const second = way(ORIGIN.latitude, 2.32, 0.02);
    const routes = parseOsmRoutes(
      { elements: [relation(1, { route: 'hiking', name: 'Boucle est' }, [second, first])] },
      AREA,
    );
    expect(routes).toHaveLength(1);
    const [route] = routes;
    expect(route.importRef).toBe('osm:relation/1');
    expect(route.name).toBe('Boucle est');
    expect(route.activityType).toBe('hike');
    // Le tronçon inversé continue le tracé au lieu de revenir sur ses pas.
    expect(route.coordinates[0][0]).toBeCloseTo(2.3, 6);
    expect(route.coordinates.at(-1)![0]).toBeCloseTo(2.34, 6);
    expect(route.distanceMeters).toBeGreaterThan(2500);
  });

  it('écarte les relations sans nom, trop courtes ou dont le départ sort du rayon', () => {
    const far = way(ORIGIN.latitude, 2.9, 0.02);
    const elements = [
      relation(1, { route: 'hiking' }, []),
      relation(2, { route: 'hiking', name: 'Sans tracé' }, [{ type: 'node', role: '' }]),
      relation(3, { route: 'unknown', name: 'Pas un sport' }),
      relation(4, { route: 'hiking', name: 'Trop courte' }, [way(ORIGIN.latitude, 2.3, 0.001)]),
      relation(5, { route: 'hiking', name: 'Trop loin' }, [far]),
    ];
    expect(parseOsmRoutes({ elements }, AREA)).toEqual([]);
    expect(parseOsmRoutes({ elements }, { origin: ORIGIN, radiusMeters: 50_000 })).toHaveLength(1);
  });

  it('somme seulement les montées du dénivelé', () => {
    expect(elevationGainMeters([10, 15, 12, 20])).toBe(13);
    expect(elevationGainMeters([])).toBe(0);
    expect(elevationGainMeters([Number.NaN, 10, Number.NaN, 20])).toBe(10);
  });

  it('écrit un GPX 1.1 avec le nom échappé et l’attribution OSM', () => {
    const route = {
      importRef: 'osm:relation/1',
      name: 'Boucle <Test> & Cie',
      activityType: 'hike' as const,
      coordinates: [
        [2.3, 49.8941],
        [2.31, 49.8941],
      ] as CoordinatePair[],
      distanceMeters: 700,
    };
    const gpx = routeGpx(route, [32.5, Number.NaN]);
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('<name>Boucle &lt;Test&gt; &amp; Cie</name>');
    expect(gpx).toContain('OpenStreetMap (ODbL), osm:relation/1');
    expect(gpx).toContain('lat="49.894100" lon="2.300000"><ele>32.5</ele>');
    // Une altitude inconnue n'écrit pas de balise vide.
    expect(gpx).toContain('lat="49.894100" lon="2.310000"></trkpt>');
  });
});
