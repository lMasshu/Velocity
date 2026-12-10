/**
 * Géométrie des tracés partagée par la bibliothèque de parcours (`routeLibrary.ts`) et la
 * carte des abonnés (`trackPrivacy.ts`) : projection locale en mètres, suffisante à
 * l'échelle d'un parcours, et allègement d'un tracé. Un module à part évite que ces deux
 * services s'importent l'un l'autre.
 */
import type { CoordinatePair } from '../entities/activity.js';

export type Point = [x: number, y: number];

const EARTH_RADIUS_METERS = 6_371_000;
const RAD = Math.PI / 180;
/** Évaluations de distance cumulées sur toutes les passes de Douglas-Peucker. */
const SIMPLIFICATION_BUDGET = 500_000;

export function projector(referenceLatitude: number): (coordinate: CoordinatePair) => Point {
  const scale = Math.cos(referenceLatitude * RAD);
  return ([longitude, latitude]) => [
    longitude * RAD * EARTH_RADIUS_METERS * scale,
    latitude * RAD * EARTH_RADIUS_METERS,
  ];
}

export const pointDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return pointDistance(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSquared));
  return pointDistance(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Douglas-Peucker : garde les points qui s'écartent de plus de `tolerance` mètres. */
function douglasPeucker(
  points: Point[],
  tolerance: number,
  budget: { remaining: number },
): number[] | null {
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    budget.remaining -= last - first - 1;
    if (budget.remaining < 0) return null;
    let farthest = -1;
    let farthestDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const distance = segmentDistance(points[i], points[first], points[last]);
      if (distance > farthestDistance) {
        farthest = i;
        farthestDistance = distance;
      }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return points.flatMap((_, i) => (keep[i] ? [i] : []));
}

/** En un passage, conserve les bornes et le point le plus saillant de chaque intervalle. */
function simplifyByIntervals(points: Point[], maxPoints: number): number[] {
  const intervals = Math.floor((maxPoints - 1) / 2);
  if (points.length <= maxPoints) return points.map((_, i) => i);

  const kept = [0];
  const end = points.length - 1;
  for (let interval = 0; interval < intervals; interval++) {
    const first = Math.floor((interval * end) / intervals);
    const last = Math.floor(((interval + 1) * end) / intervals);
    let farthest = first;
    let farthestDistance = 5;
    for (let i = first + 1; i < last; i++) {
      const distance = segmentDistance(points[i], points[first], points[last]);
      if (distance > farthestDistance) {
        farthest = i;
        farthestDistance = distance;
      }
    }
    if (farthest !== first) kept.push(farthest);
    kept.push(last);
  }
  return kept;
}

/**
 * Tracé allégé d'au plus `maxPoints` points, premier et dernier compris, avec un repli
 * linéaire si le budget est épuisé.
 */
export function simplifyLine(coordinates: CoordinatePair[], maxPoints: number): CoordinatePair[] {
  if (coordinates.length <= 2) return coordinates;
  const project = projector(coordinates[0][1]);
  const points = coordinates.map(project);
  const budget = { remaining: SIMPLIFICATION_BUDGET };
  let tolerance = 5;
  let kept = douglasPeucker(points, tolerance, budget);
  while (kept && kept.length > maxPoints) {
    tolerance *= 2;
    kept = douglasPeucker(points, tolerance, budget);
  }
  return (kept ?? simplifyByIntervals(points, maxPoints)).map((i) => coordinates[i]);
}
