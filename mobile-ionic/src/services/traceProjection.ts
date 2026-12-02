/** Point GPS d'un tracé : [longitude, latitude]. */
export type TracePoint = [longitude: number, latitude: number];

export const TRACE_WIDTH = 300;
export const TRACE_HEIGHT = 96;
const PADDING = 8;
/** Au-delà, les points sont échantillonnés : le dessin reste léger pour une longue sortie. */
const MAX_POINTS = 200;

export const MAP_TRACE_WIDTH = 640;
export const MAP_TRACE_HEIGHT = 256;

function mercatorY(latitude: number) {
  const radians = (latitude * Math.PI) / 180;
  return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2;
}

export function projectMapTrace(coordinates: TracePoint[]) {
  const valid = coordinates.filter(
    ([lng, lat]) =>
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      Math.abs(lng) <= 180 &&
      Math.abs(lat) <= 85.05112878,
  );
  if (valid.length < 2) return null;

  const origin = valid[0][0];
  const points = valid.map(([lng, lat]) => [
    (((lng - origin + 540) % 360) - 180 + origin) / 360,
    mercatorY(lat),
  ]);
  let [minX, minY] = points[0];
  let [maxX, maxY] = points[0];
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (minX === maxX && minY === maxY) return null;

  const centerX = (minX + maxX) / 2;
  const longitude = Number((((centerX * 360 + 540) % 360) - 180).toFixed(6));
  const latitude = Number(
    (
      (Math.atan(Math.sinh(Math.PI * (1 - minY - maxY))) * 180) /
      Math.PI
    ).toFixed(6),
  );
  const fittedZoom = Math.log2(
    Math.min(
      (MAP_TRACE_WIDTH - 48) / (maxX - minX),
      (MAP_TRACE_HEIGHT - 48) / (maxY - minY),
    ) / 512,
  );
  if (fittedZoom < 0) return null;
  const zoom = Math.min(20, Math.floor(fittedZoom * 100) / 100);
  const world = 512 * 2 ** zoom;
  const cameraX = longitude / 360 + Math.round(centerX - longitude / 360);
  const cameraY = mercatorY(latitude);
  const step = Math.max(1, Math.ceil(points.length / MAX_POINTS));
  return {
    camera: `${longitude},${latitude},${zoom}`,
    points: points
      .filter((_, i) => i % step === 0 || i === points.length - 1)
      .map(([x, y]) => [
        Math.round((MAP_TRACE_WIDTH / 2 + (x - cameraX) * world) * 10) / 10,
        Math.round((MAP_TRACE_HEIGHT / 2 + (y - cameraY) * world) * 10) / 10,
      ]),
  };
}

/**
 * Projette le tracé GPS dans le cadre du dessin, sans le déformer
 * (la longitude est corrigée par la latitude) et centré.
 * Renvoie `null` s'il n'y a pas au moins deux points valides.
 */
export function projectTrace(
  coordinates: TracePoint[],
  width = TRACE_WIDTH,
  height = TRACE_HEIGHT,
  padding = PADDING,
): [number, number][] | null {
  const valid = coordinates.filter(
    ([lng, lat]) =>
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180,
  );
  if (valid.length < 2) return null;

  const step = Math.max(1, Math.ceil(valid.length / MAX_POINTS));
  const sampled = valid.filter(
    (_, i) => i % step === 0 || i === valid.length - 1,
  );

  const meanLat =
    sampled.reduce((sum, [, lat]) => sum + lat, 0) / sampled.length;
  const kx = Math.cos((meanLat * Math.PI) / 180);
  const xs = sampled.map(([lng]) => lng * kx);
  const ys = sampled.map(([, lat]) => lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = Math.max(...ys) - minY;
  const span = Math.max(spanX, spanY);
  if (span === 0) return null;

  const scale = Math.min(
    (width - 2 * padding) / (spanX || span),
    (height - 2 * padding) / (spanY || span),
  );
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  const round = (n: number) => Math.round(n * 10) / 10;
  // Le nord en haut : la latitude croît vers le haut de l'écran.
  return xs.map((x, i) => [
    round(offsetX + (x - minX) * scale),
    round(height - (offsetY + (ys[i] - minY) * scale)),
  ]);
}
