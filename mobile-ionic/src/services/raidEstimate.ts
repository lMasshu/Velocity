import type { LiveRaid, RaidSample } from "../data/liveRaid";

function insideRing(x: number, y: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

export function estimateRaidDamage(
  a: RaidSample,
  b: RaidSample,
  raids: LiveRaid[],
): number {
  const elapsed = (Date.parse(b.recordedAt) - Date.parse(a.recordedAt)) / 1000;
  if (
    a.period !== b.period ||
    elapsed <= 0 ||
    elapsed > 20 ||
    Math.max(a.accuracyM, b.accuracyM) > 35
  )
    return 0;
  const longitude = (a.longitude + b.longitude) / 2;
  const latitude = (a.latitude + b.latitude) / 2;
  const inZone = raids.some(({ zone, expiresAt }) => {
    if (!zone) return false;
    if (expiresAt && Date.parse(b.recordedAt) >= Date.parse(expiresAt))
      return false;
    const polygons =
      zone.type === "Polygon" ? [zone.coordinates] : zone.coordinates;
    return polygons.some(
      ([outer, ...holes]) =>
        outer &&
        insideRing(longitude, latitude, outer) &&
        !holes.some((hole) => insideRing(longitude, latitude, hole)),
    );
  });
  if (!inZone) return 0;
  // shortcut: midpoint and base damage only; the server clips borders and applies bonuses.
  const distance =
    111_195 *
    Math.hypot(
      (b.longitude - a.longitude) * Math.cos((latitude * Math.PI) / 180),
      b.latitude - a.latitude,
    );
  return distance / elapsed >= 0.3 ? distance * 0.1 : 0;
}
