/**
 * Itinéraires balisés d'OpenStreetMap (licence ODbL) récupérés par l'API Overpass,
 * convertis en tracés et en GPX. Aucune donnée propriétaire : les sites de randonnée
 * qui interdisent la reprise de leurs tracés ne sont pas utilisés.
 */
import type { ActivityType, CoordinatePair } from '../entities/activity.js';
import { metersBetween, trackLengthMeters } from './routeLibrary.js';

/** Sports OSM repris dans la bibliothèque, avec le tag `route` qui les désigne. */
const ROUTE_TAG_SPORTS: Record<string, ActivityType> = {
  hiking: 'hike',
  foot: 'walk',
  bicycle: 'bike',
  mtb: 'mtb',
};

export interface OsmRoute {
  /** Référence stable de la source, clé d'idempotence : `osm:relation/123`. */
  importRef: string;
  name: string;
  activityType: ActivityType;
  coordinates: CoordinatePair[];
  distanceMeters: number;
}

interface OverpassMember {
  type?: string;
  role?: string;
  geometry?: { lat: number; lon: number }[];
}

interface OverpassElement {
  type?: string;
  id?: number;
  tags?: Record<string, string>;
  members?: OverpassMember[];
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

/** Rôles de membres qui ne font pas partie du tracé principal (variantes, accès). */
const SKIPPED_ROLES = new Set(['alternative', 'approach', 'excursion', 'stop', 'platform']);

/** Requête Overpass : itinéraires nommés autour d'un point, géométrie comprise. */
export function overpassQuery(origin: { latitude: number; longitude: number }, radiusMeters: number): string {
  return `[out:json][timeout:300];
relation["route"~"^(hiking|foot|bicycle|mtb)$"]["name"](around:${Math.round(radiusMeters)},${origin.latitude},${origin.longitude});
out geom;`;
}

/** Sport de la bibliothèque pour les tags d'une relation, ou `null` si non repris. */
export function osmSport(tags: Record<string, string> | undefined): ActivityType | null {
  const route = tags?.route;
  if (!route) return null;
  const sport = ROUTE_TAG_SPORTS[route];
  if (!sport) return null;
  // Un itinéraire vélo étiqueté VTT ou avec une échelle de difficulté VTT reste du VTT.
  if (sport === 'bike' && (tags?.mtb === 'yes' || tags?.['mtb:scale'] !== undefined)) return 'mtb';
  return sport;
}

/**
 * Met bout à bout les tronçons d'une relation : chacun démarre où le précédent
 * s'arrête, mais ni l'ordre ni le sens des ways ne sont garantis. Le premier membre
 * donne le point de départ ; les autres sont ajoutés avant ou après selon leur proximité.
 */
function chainSegments(segments: CoordinatePair[][]): CoordinatePair[] {
  const remaining = [...segments];
  const track = [...remaining.shift()!];
  while (remaining.length > 0) {
    const head = track[0];
    const tail = track[track.length - 1];
    let nearest = 0;
    let nearestDistance = Infinity;
    let atTail = true;
    let reversed = false;
    remaining.forEach((segment, index) => {
      const ends = [
        { point: segment[0], isFirst: true },
        { point: segment[segment.length - 1], isFirst: false },
      ];
      for (const { point, isFirst } of ends) {
        const toTail = metersBetween(tail, point);
        if (toTail < nearestDistance) {
          nearest = index;
          nearestDistance = toTail;
          atTail = true;
          reversed = !isFirst;
        }
        const toHead = metersBetween(head, point);
        if (toHead < nearestDistance) {
          nearest = index;
          nearestDistance = toHead;
          atTail = false;
          reversed = isFirst;
        }
      }
    });
    const next = remaining.splice(nearest, 1)[0];
    const oriented = reversed ? [...next].reverse() : next;
    if (atTail) track.push(...oriented);
    else track.unshift(...oriented);
  }
  return track;
}

function withoutRepeats(points: CoordinatePair[]): CoordinatePair[] {
  return points.filter(
    (point, index) =>
      index === 0 || point[0] !== points[index - 1][0] || point[1] !== points[index - 1][1],
  );
}

/**
 * Relations Overpass → itinéraires exploitables : tracé continu, au moins 1 km,
 * départ dans le rayon demandé (une GR qui traverse la zone sans y partir est écartée).
 */
export function parseOsmRoutes(
  payload: unknown,
  area: { origin: { latitude: number; longitude: number }; radiusMeters: number },
): OsmRoute[] {
  const elements = (payload as OverpassResponse | null)?.elements;
  if (!Array.isArray(elements)) return [];
  const routes: OsmRoute[] = [];
  for (const element of elements) {
    if (element.type !== 'relation' || typeof element.id !== 'number') continue;
    const activityType = osmSport(element.tags);
    const name = element.tags?.name?.trim();
    if (!activityType || !name) continue;
    const segments = (element.members ?? [])
      .filter(
        (member) =>
          member.type === 'way' &&
          !SKIPPED_ROLES.has(member.role ?? '') &&
          Array.isArray(member.geometry) &&
          member.geometry.length >= 2,
      )
      .map((member) => member.geometry!.map(({ lon, lat }) => [lon, lat] as CoordinatePair));
    if (segments.length === 0) continue;
    const coordinates = withoutRepeats(chainSegments(segments));
    if (coordinates.length < 10) continue;
    const distanceMeters = trackLengthMeters(coordinates);
    if (distanceMeters < 1000) continue;
    const start = coordinates[0];
    if (metersBetween(start, [area.origin.longitude, area.origin.latitude]) > area.radiusMeters) continue;
    routes.push({
      importRef: `osm:relation/${element.id}`,
      name,
      activityType,
      coordinates,
      distanceMeters,
    });
  }
  return routes;
}

/** Dénivelé positif cumulé d'une suite d'altitudes ; les valeurs inconnues sont ignorées. */
export function elevationGainMeters(elevations: number[]): number {
  let gain = 0;
  let previous: number | null = null;
  for (const elevation of elevations) {
    if (!Number.isFinite(elevation)) continue;
    if (previous !== null && elevation > previous) gain += elevation - previous;
    previous = elevation;
  }
  return Math.round(gain);
}

const escapeXml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

/** GPX 1.1 d'un itinéraire importé, altitudes incluses quand elles sont connues. */
export function routeGpx(route: OsmRoute, elevations: number[] = []): string {
  const points = route.coordinates.map(([lon, lat], index) => {
    const elevation = elevations[index];
    const ele = Number.isFinite(elevation) ? `<ele>${elevation.toFixed(1)}</ele>` : '';
    return `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${ele}</trkpt>`;
  });
  const name = escapeXml(route.name);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Stride Quest" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${name}</name>
    <desc>Source : OpenStreetMap (ODbL), ${escapeXml(route.importRef)}</desc>
  </metadata>
  <trk>
    <name>${name}</name>
    <trkseg>
${points.join('\n')}
    </trkseg>
  </trk>
</gpx>
`;
}
