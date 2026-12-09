/**
 * Remplit la bibliothèque de parcours avec les itinéraires balisés d'OpenStreetMap
 * (licence ODbL), dans un rayon donné autour d'un point (Amiens par défaut).
 *
 *   npm --prefix apps/api run routes:import
 *   npm --prefix apps/api run routes:import -- --radius-km=50 --dry-run
 *
 * Les GPX sont écrits dans `--out` (`.gpx-import/` par défaut) et les tracés allégés
 * sont enregistrés en base, publiés sans passage et marqués `imported`. Relancer le
 * script ne duplique rien : la référence OSM sert de clé.
 */
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import {
  elevationGainMeters,
  overpassQuery,
  parseOsmRoutes,
  routeGpx,
  type OsmRoute,
} from '../core/services/osmRouteImport.js';
import { RouteLibraryService } from '../core/services/routeLibrary.js';
import { PgRouteLibraryRepository } from '../infrastructure/repositories/postgres/pgRouteLibraryRepo.js';

const AMIENS = { latitude: 49.8941, longitude: 2.2958 };
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const IGN_ELEVATION_URL = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json';
const USER_AGENT = 'stride-quest-route-import/1.0 (bibliothèque de parcours)';
/** Points d'altitude demandés par itinéraire : assez pour un dénivelé utile, pas pour saturer l'IGN. */
const ELEVATION_SAMPLES = 200;

interface Options {
  center: { latitude: number; longitude: number };
  radiusKm: number;
  outDir: string;
  dryRun: boolean;
  withElevation: boolean;
  limit: number | null;
  overpass: string[];
}

function parseOptions(argv: string[]): Options {
  const value = (name: string): string | undefined =>
    argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const center = (value('center') ?? `${AMIENS.latitude},${AMIENS.longitude}`)
    .split(',')
    .map(Number);
  if (center.length !== 2 || center.some((coordinate) => !Number.isFinite(coordinate))) {
    throw new Error('--center attend "latitude,longitude".');
  }
  const radiusKm = Number(value('radius-km') ?? 100);
  if (!Number.isFinite(radiusKm) || radiusKm <= 0) throw new Error('--radius-km doit être un nombre positif.');
  const limit = value('limit');
  return {
    center: { latitude: center[0], longitude: center[1] },
    radiusKm,
    outDir: resolve(value('out') ?? '.gpx-import'),
    dryRun: argv.includes('--dry-run'),
    withElevation: !argv.includes('--no-elevation'),
    limit: limit === undefined ? null : Number(limit),
    overpass: value('overpass') ? [value('overpass')!] : OVERPASS_ENDPOINTS,
  };
}

/** Requête HTTP avec réessais : Overpass répond souvent 429/502 quand il est saturé. */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  label: string,
  attempts = 4,
): Promise<Response> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.ok) return response;
      if (![429, 500, 502, 503, 504].includes(response.status) || attempt === attempts) {
        throw new Error(`${label} : HTTP ${response.status}.`);
      }
      const wait = 5000 * 2 ** (attempt - 1);
      console.warn(`  ${label} : HTTP ${response.status}, nouvel essai dans ${wait / 1000} s…`);
      await sleep(wait);
    } catch (error) {
      if (attempt === attempts) throw error;
      const wait = 5000 * 2 ** (attempt - 1);
      console.warn(`  ${label} : ${(error as Error).message}, nouvel essai dans ${wait / 1000} s…`);
      await sleep(wait);
    }
  }
  throw new Error(`${label} : échec.`);
}

async function overpass(query: string, endpoints: string[]): Promise<unknown> {
  let lastError: unknown = new Error('Aucun serveur Overpass disponible.');
  for (const endpoint of endpoints) {
    try {
      const response = await fetchWithRetry(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.timeout(300_000),
        },
        `Overpass ${new URL(endpoint).host}`,
      );
      const text = await response.text();
      if (!text.trimStart().startsWith('{')) {
        throw new Error(`${new URL(endpoint).host} n’a pas renvoyé de JSON.`);
      }
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      console.warn(`  ${(error as Error).message}`);
    }
  }
  throw lastError;
}

/** Indices régulièrement répartis, premier et dernier compris. */
function sampleIndices(length: number, count: number): number[] {
  if (length <= count) return Array.from({ length }, (_, index) => index);
  const step = (length - 1) / (count - 1);
  return Array.from({ length: count }, (_, index) => Math.round(index * step));
}

async function ignElevations(lons: number[], lats: number[]): Promise<(number | null)[]> {
  const url = new URL(IGN_ELEVATION_URL);
  url.searchParams.set('lon', lons.join('|'));
  url.searchParams.set('lat', lats.join('|'));
  url.searchParams.set('resource', 'ign_rge_alti_wld');
  url.searchParams.set('zonly', 'true');
  url.searchParams.set('indent', 'false');
  const response = await fetchWithRetry(url.toString(), { headers: { 'User-Agent': USER_AGENT } }, 'IGN', 2);
  const payload = (await response.json()) as { elevations?: (number | null)[] };
  return Array.isArray(payload.elevations) ? payload.elevations : [];
}

function fileSlug(route: OsmRoute): string {
  const name = route.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${route.importRef.replace(/[^a-z0-9]+/gi, '-')}-${name || 'itineraire'}`;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  await mkdir(options.outDir, { recursive: true });
  console.log(
    `Itinéraires OSM dans un rayon de ${options.radiusKm} km autour de ` +
      `${options.center.latitude}, ${options.center.longitude} (OpenStreetMap, ODbL).`,
  );

  const payload = await overpass(
    overpassQuery(options.center, options.radiusKm * 1000),
    options.overpass,
  );
  let routes = parseOsmRoutes(payload, {
    origin: options.center,
    radiusMeters: options.radiusKm * 1000,
  });
  console.log(`${routes.length} itinéraires exploitables.`);
  if (options.limit !== null) routes = routes.slice(0, options.limit);

  const service = options.dryRun
    ? null
    : (() => {
        const connectionString = process.env.DATABASE_URL;
        if (!connectionString) throw new Error('DATABASE_URL manquant (ou lancer avec --dry-run).');
        const pool = new Pool({ connectionString });
        return { pool, library: new RouteLibraryService(new PgRouteLibraryRepository(pool)) };
      })();

  let created = 0;
  let exists = 0;
  let skipped = 0;
  const bySport = new Map<string, number>();

  for (const [index, route] of routes.entries()) {
    const prefix = `[${index + 1}/${routes.length}] ${route.name}`;
    let elevations: number[] = [];
    if (options.withElevation) {
      const indices = sampleIndices(route.coordinates.length, ELEVATION_SAMPLES);
      try {
        const sampled = await ignElevations(
          indices.map((position) => route.coordinates[position][0]),
          indices.map((position) => route.coordinates[position][1]),
        );
        elevations = new Array<number>(route.coordinates.length).fill(Number.NaN);
        indices.forEach((position, order) => {
          const value = sampled[order];
          if (typeof value === 'number' && Number.isFinite(value)) elevations[position] = value;
        });
      } catch (error) {
        console.warn(`  ${prefix} : altitude indisponible (${(error as Error).message}).`);
      }
    }
    const climbed = elevationGainMeters(elevations.filter(Number.isFinite));

    const file = join(options.outDir, `${fileSlug(route)}.gpx`);
    await writeFile(file, routeGpx(route, elevations), 'utf8');

    if (!service) {
      console.log(`  ${prefix} → ${file}`);
      skipped += 1;
      continue;
    }
    try {
      const outcome = await service.library.addImportedRoute({
        importRef: route.importRef,
        name: route.name,
        activityType: route.activityType,
        coordinates: route.coordinates,
        distanceMeters: route.distanceMeters,
        elevationGainMeters: climbed,
      });
      if (outcome === 'created') {
        created += 1;
        bySport.set(route.activityType, (bySport.get(route.activityType) ?? 0) + 1);
        console.log(`  ${prefix} → ${file}`);
      } else {
        exists += 1;
      }
    } catch (error) {
      console.error(`  ${prefix} : import impossible (${(error as Error).message}).`);
      skipped += 1;
    }
  }

  await service?.pool.end();
  console.log(
    `\n${created} parcours importé(s), ${exists} déjà présent(s), ${skipped} ignoré(s).` +
      (options.dryRun ? ' GPX écrits dans ' + options.outDir : ''),
  );
  for (const [sport, count] of [...bySport].sort()) console.log(`  ${sport} : ${count}`);
  if (created > 0) console.log('Migration requise sur une base existante : 037_route_library_imports.sql');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
