/** Point GPS d'un tracé : [longitude, latitude]. */
export type TracePoint = [longitude: number, latitude: number];

/**
 * Morceau continu d'un tracé. `hidden` marque la partie masquée pour les amis
 * (autour du départ et de l'arrivée), que seul le propriétaire voit.
 */
export interface TracePortion {
  points: TracePoint[];
  hidden?: boolean;
}

/** Point du dessin : [x, y], y vers le bas. */
export type ScreenPoint = [x: number, y: number];

export interface ProjectedPortion {
  points: ScreenPoint[];
  hidden: boolean;
}

export interface TraceProjection {
  portions: ProjectedPortion[];
  /** Projette un point de plus (le curseur) avec la même caméra ; null s'il est invalide. */
  project: (point: TracePoint) => ScreenPoint | null;
}

export interface MapTraceProjection extends TraceProjection {
  /** Caméra de l'image statique Mapbox : « longitude,latitude,zoom ». */
  camera: string;
}

export type TraceVariant = "card" | "hero";

export interface TraceFrame {
  width: number;
  height: number;
  /** Points dessinés au plus, toutes portions confondues. */
  maxPoints: number;
}

/**
 * Cadre du dessin, identique à celui de l'image Mapbox (servie en @2x) : vignette des
 * listes et grande carte du détail d'une sortie.
 */
export const TRACE_FRAMES: Record<TraceVariant, TraceFrame> = {
  card: { width: 640, height: 256, maxPoints: 200 },
  hero: { width: 640, height: 400, maxPoints: 400 },
};

/** Marge autour du tracé, en points du cadre : les extrémités restent dans l'image. */
const FRAME_PADDING = 24;
const MAX_LATITUDE = 90;
/** Au-delà, la projection de Mercator des tuiles web n'est plus définie. */
const MAX_MERCATOR_LATITUDE = 85.05112878;
const TILE_SIZE = 512;
const MAX_ZOOM = 20;

/** Portion retenue pour le dessin : points valides, au moins deux distincts. */
interface DrawablePortion {
  points: TracePoint[];
  hidden: boolean;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

function mercatorY(latitude: number) {
  const radians = (latitude * Math.PI) / 180;
  return (1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2;
}

/** Ramène la longitude à moins d'un demi-tour de l'origine : un tracé qui franchit l'antiméridien reste d'un seul tenant. */
function unwrapLongitude(longitude: number, origin: number) {
  return ((longitude - origin + 540) % 360) - 180 + origin;
}

function isValidPoint([longitude, latitude]: TracePoint, maxLatitude: number) {
  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= maxLatitude
  );
}

/** Garde les portions qui tracent un trait : au moins deux points valides et distincts. */
function drawablePortions(
  portions: TracePortion[],
  maxLatitude: number,
): DrawablePortion[] {
  return portions.flatMap((portion) => {
    const points = portion.points.filter((point) =>
      isValidPoint(point, maxLatitude),
    );
    const [first] = points;
    const moves = points.some(
      ([longitude, latitude]) =>
        longitude !== first[0] || latitude !== first[1],
    );
    return moves ? [{ points, hidden: portion.hidden === true }] : [];
  });
}

/**
 * Tout le tracé cadre la vue, partie masquée comprise : le propriétaire voit en entier
 * ce que ses amis ne voient pas, départ et arrivée compris. La carte d'un ami ne reçoit
 * que des parties visibles.
 */
function framingPoints(portions: DrawablePortion[]): TracePoint[] {
  return portions.flatMap((portion) => portion.points);
}

/** Boîte englobante, sans `Math.min(...points)` qui déborde la pile sur une très longue sortie. */
function boundsOf(points: ScreenPoint[]): Bounds {
  const bounds = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  for (const [x, y] of points) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return bounds;
}

/** `count` points régulièrement espacés, le premier et le dernier compris. */
function samplePoints<T>(points: T[], count: number): T[] {
  if (points.length <= count) return points;
  return Array.from(
    { length: count },
    (_, index) =>
      points[Math.round((index * (points.length - 1)) / (count - 1))],
  );
}

/**
 * Répartit le budget de points entre les portions, au prorata de leur longueur :
 * le dessin reste léger pour une longue sortie et chaque portion garde ses extrémités.
 */
function samplePortions(
  portions: DrawablePortion[],
  maxPoints: number,
): DrawablePortion[] {
  const total = portions.reduce(
    (sum, portion) => sum + portion.points.length,
    0,
  );
  if (total <= maxPoints) return portions;

  return portions.map((portion) => ({
    ...portion,
    points: samplePoints(
      portion.points,
      Math.max(2, Math.floor((maxPoints * portion.points.length) / total)),
    ),
  }));
}

/** Échantillonne puis projette les portions ; le curseur passe par la même caméra. */
function projectWithCamera(
  portions: DrawablePortion[],
  frame: TraceFrame,
  toScreen: (point: TracePoint) => ScreenPoint,
  maxLatitude: number,
): TraceProjection {
  return {
    portions: samplePortions(portions, frame.maxPoints).map(
      ({ points, hidden }) => ({ hidden, points: points.map(toScreen) }),
    ),
    project: (point) =>
      isValidPoint(point, maxLatitude) ? toScreen(point) : null,
  };
}

/**
 * Projette les portions dans le cadre du dessin, sans les déformer (la longitude est
 * corrigée par la latitude) et centrées. Toutes partagent la même caméra.
 * Renvoie `null` s'il n'y a pas au moins une portion de deux points distincts.
 */
export function projectPortions(
  portions: TracePortion[],
  frame: TraceFrame,
  padding = FRAME_PADDING,
): TraceProjection | null {
  const drawable = drawablePortions(portions, MAX_LATITUDE);
  if (drawable.length === 0) return null;

  const framing = framingPoints(drawable);
  const meanLatitude =
    framing.reduce((sum, [, latitude]) => sum + latitude, 0) / framing.length;
  const kx = Math.cos((meanLatitude * Math.PI) / 180);
  const { minX, minY, maxX, maxY } = boundsOf(
    framing.map(([longitude, latitude]) => [longitude * kx, latitude]),
  );
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const span = Math.max(spanX, spanY);
  if (span === 0) return null;

  const { width, height } = frame;
  const scale = Math.min(
    (width - 2 * padding) / (spanX || span),
    (height - 2 * padding) / (spanY || span),
  );
  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;
  // Le nord en haut : la latitude croît vers le haut de l'écran.
  const toScreen = ([longitude, latitude]: TracePoint): ScreenPoint => [
    round1(offsetX + (longitude * kx - minX) * scale),
    round1(height - (offsetY + (latitude - minY) * scale)),
  ];

  return projectWithCamera(drawable, frame, toScreen, MAX_LATITUDE);
}

/**
 * Cadre les portions pour l'image statique Mapbox : seule la caméra part chez Mapbox,
 * jamais la géométrie. Les portions et le curseur sont projetés avec cette caméra.
 */
export function projectMapPortions(
  portions: TracePortion[],
  frame: TraceFrame,
): MapTraceProjection | null {
  const drawable = drawablePortions(portions, MAX_MERCATOR_LATITUDE);
  if (drawable.length === 0) return null;

  const framing = framingPoints(drawable);
  const origin = framing[0][0];
  const toWorld = ([longitude, latitude]: TracePoint): ScreenPoint => [
    unwrapLongitude(longitude, origin) / 360,
    mercatorY(latitude),
  ];
  const { minX, minY, maxX, maxY } = boundsOf(framing.map(toWorld));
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
      (frame.width - 2 * FRAME_PADDING) / (maxX - minX),
      (frame.height - 2 * FRAME_PADDING) / (maxY - minY),
    ) / TILE_SIZE,
  );
  if (fittedZoom < 0) return null;

  const zoom = Math.min(MAX_ZOOM, Math.floor(fittedZoom * 100) / 100);
  const world = TILE_SIZE * 2 ** zoom;
  const cameraX = longitude / 360 + Math.round(centerX - longitude / 360);
  const cameraY = mercatorY(latitude);
  const toScreen = (point: TracePoint): ScreenPoint => {
    const [x, y] = toWorld(point);
    return [
      round1(frame.width / 2 + (x - cameraX) * world),
      round1(frame.height / 2 + (y - cameraY) * world),
    ];
  };

  return {
    camera: `${longitude},${latitude},${zoom}`,
    ...projectWithCamera(drawable, frame, toScreen, MAX_MERCATOR_LATITUDE),
  };
}
