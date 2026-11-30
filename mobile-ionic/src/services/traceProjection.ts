/** Point GPS d'un tracé : [longitude, latitude]. */
export type TracePoint = [longitude: number, latitude: number];

export const TRACE_WIDTH = 300;
export const TRACE_HEIGHT = 96;
const PADDING = 8;
/** Au-delà, les points sont échantillonnés : le dessin reste léger pour une longue sortie. */
const MAX_POINTS = 200;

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
