import { usesSpeed } from "../../services/activityStats";
import { formatPace } from "../../services/friendActivityFormat";

// Réexportée pour les graphiques et le détail d'une sortie : une seule écriture de l'allure.
export { formatPace };

/** Point des graphiques fourni par l'analyse d'une sortie, trié par distance. */
export interface ChartPoint {
  meters: number;
  altitudeMeters: number | null;
  speedMetersPerSecond: number | null;
  /** Segment d'origine (les seaux ne chevauchent pas deux portions). */
  portion: number;
}

/** Côté du repère SVG des courbes : x et y y sont des pourcentages de la zone de tracé. */
export const PLOT_SIZE = 100;

/** Marge haute et basse, en % : une courbe posée sur une borne n'est pas rognée. */
const PLOT_INSET = 4;

/**
 * Nombre d'intervalles visé pour arrondir les bornes d'un axe. Seules les deux bornes
 * sont graduées : un pas fin, d'environ un dixième de l'écart, garde la courbe sur plus
 * des deux tiers de la hauteur. Avec 4, un vélo de 170 à 610 m avait un axe de 0 à 800 m.
 */
const TARGET_INTERVALS = 10;

export type PlotPoint = [x: number, y: number];

export interface PlotScale {
  x: (meters: number) => number;
  y: (value: number) => number;
}

export interface ChartDomain {
  min: number;
  max: number;
}

/** Graduation : position en % (de gauche à droite, ou de haut en bas) et libellé. */
export interface AxisTick {
  position: number;
  label: string;
}

export interface DomainOptions {
  /** Part des valeurs ignorée à chaque extrémité, contre les pics de GPS. */
  trim: number;
  /** Écart minimal de l'axe : une sortie plate ne grossit pas le bruit. */
  minSpan: number;
  /** Pas « ronds » autorisés, croissants. */
  steps: readonly number[];
  /** Borne basse minimale : une vitesse n'est jamais négative. */
  floor?: number;
}

export type ChartKind = "altitude" | "pace" | "speed";

export interface ChartSpec {
  kind: ChartKind;
  title: string;
  unit: string;
  /** Nom de la mesure dans la lecture du curseur : « altitude », « allure »… */
  spokenName: string;
  /** Allure : la plus petite valeur, la plus rapide, est en haut. */
  inverted: boolean;
  valueOf: (point: ChartPoint) => number | null;
  formatTick: (value: number) => string;
  formatReading: (value: number) => string;
  domain: DomainOptions;
}

export interface ChartModel {
  spec: ChartSpec;
  /** Valeur de chaque point, dans l'ordre des points ; null quand elle manque. */
  values: (number | null)[];
  domain: ChartDomain;
  /** Bornes de l'axe des valeurs, la plus haute à l'écran d'abord. */
  ticks: AxisTick[];
  linePath: string;
  /** Aire douce sous la courbe d'altitude ; null pour les autres. */
  areaPath: string | null;
}

export interface CursorReading {
  spec: ChartSpec;
  value: number | null;
  /** Ordonnée du point lu, en %, ou null sans valeur. */
  y: number | null;
}

const integerFormat = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 0,
});
const upToOneDecimal = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 1,
});
const oneDecimal = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const twoDecimals = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const round2 = (value: number) => Math.round(value * 100) / 100;

const finiteOrNull = (value: number | null) =>
  value !== null && Number.isFinite(value) ? value : null;

/** Allure en secondes par `unitMeters` (1 000 m, ou 100 m en natation) ; null à l'arrêt. */
export function paceSeconds(
  speedMetersPerSecond: number,
  unitMeters: number,
): number | null {
  return speedMetersPerSecond > 0 ? unitMeters / speedMetersPerSecond : null;
}

export function kilometersPerHour(speedMetersPerSecond: number): number {
  return speedMetersPerSecond * 3.6;
}

/** Altitude entière, sans « -0 » quand l'arrondi tombe sur zéro. */
function formatAltitude(meters: number): string {
  return integerFormat.format(Math.round(meters) || 0);
}

/** Distance du curseur, au décamètre : « 2,45 km ». */
export function formatCursorDistance(meters: number): string {
  return `${twoDecimals.format(Math.max(0, meters) / 1000)} km`;
}

/** Graduation de l'axe des distances : « 0 km », « 2,5 km ». */
export function formatAxisDistance(meters: number): string {
  return `${upToOneDecimal.format(Math.max(0, meters) / 1000)} km`;
}

const ALTITUDE: ChartSpec = {
  kind: "altitude",
  title: "Altitude",
  unit: "m",
  spokenName: "altitude",
  inverted: false,
  valueOf: (point) => finiteOrNull(point.altitudeMeters),
  formatTick: formatAltitude,
  formatReading: (value) => `${formatAltitude(value)} m`,
  domain: {
    trim: 0,
    minSpan: 20,
    steps: [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000],
  },
};

const SPEED: ChartSpec = {
  kind: "speed",
  title: "Vitesse",
  unit: "km/h",
  spokenName: "vitesse",
  inverted: false,
  valueOf: (point) => {
    const speed = finiteOrNull(point.speedMetersPerSecond);
    return speed === null ? null : kilometersPerHour(speed);
  },
  formatTick: (value) => upToOneDecimal.format(value),
  formatReading: (value) => `${oneDecimal.format(value)} km/h`,
  domain: {
    trim: 0.02,
    minSpan: 4,
    steps: [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50],
    floor: 0,
  },
};

const PACE_STEPS = [5, 10, 15, 30, 60, 120, 300, 600];

/** Allure par km, ou par 100 m pour la natation : l'axe est inversé, le plus rapide en haut. */
function paceSpec(unitMeters: number, unitLabel: string): ChartSpec {
  return {
    kind: "pace",
    title: "Allure",
    unit: `min/${unitLabel}`,
    spokenName: "allure",
    inverted: true,
    valueOf: (point) => {
      const speed = finiteOrNull(point.speedMetersPerSecond);
      return speed === null ? null : paceSeconds(speed, unitMeters);
    },
    formatTick: formatPace,
    formatReading: (value) => `${formatPace(value)}/${unitLabel}`,
    domain: { trim: 0.02, minSpan: 30, steps: PACE_STEPS, floor: 0 },
  };
}

const PACE_PER_KM = paceSpec(1000, "km");
const PACE_PER_100_M = paceSpec(100, "100 m");

/** Graphiques d'une sortie : l'altitude, puis la vitesse (vélo, VTT, ski de fond) ou l'allure. */
export function chartSpecs(activityType: string): ChartSpec[] {
  if (usesSpeed(activityType)) return [ALTITUDE, SPEED];
  return [ALTITUDE, activityType === "swim" ? PACE_PER_100_M : PACE_PER_KM];
}

/** Quantile d'une liste triée, par interpolation linéaire. */
function quantile(sorted: number[], ratio: number): number {
  const position = (sorted.length - 1) * ratio;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/** Plus petit pas « rond » au moins égal au pas brut. */
function niceStep(rawStep: number, steps: readonly number[]): number {
  const largest = steps[steps.length - 1];
  return (
    steps.find((step) => step >= rawStep) ??
    largest * Math.ceil(rawStep / largest)
  );
}

/**
 * Domaine lisible de l'axe des valeurs : extrêmes (sans les pics si `trim` > 0), élargis
 * à l'écart minimal, puis bornes arrondies au pas rond. Null sans valeur.
 */
export function valueDomain(
  values: number[],
  options: DomainOptions,
): ChartDomain | null {
  if (values.length === 0) return null;

  const sorted = [...values].sort((a, b) => a - b);
  let low = quantile(sorted, options.trim);
  let high = quantile(sorted, 1 - options.trim);
  if (high - low < options.minSpan) {
    const center = (low + high) / 2;
    low = center - options.minSpan / 2;
    high = center + options.minSpan / 2;
  }

  const step = niceStep((high - low) / TARGET_INTERVALS, options.steps);
  const min = Math.floor(low / step) * step;
  return {
    min: options.floor === undefined ? min : Math.max(options.floor, min),
    max: Math.ceil(high / step) * step,
  };
}

/** Abscisse (0 à 100) d'une distance sur l'axe commun. */
export function xForMeters(meters: number, totalMeters: number): number {
  if (totalMeters <= 0) return 0;
  return clamp((meters / totalMeters) * PLOT_SIZE, 0, PLOT_SIZE);
}

/** Ordonnée (0 en haut) d'une valeur, bornée au domaine ; `inverted` met la plus petite en haut. */
export function yForValue(
  value: number,
  domain: ChartDomain,
  inverted: boolean,
): number {
  const ratio = clamp((value - domain.min) / (domain.max - domain.min), 0, 1);
  const fromTop = inverted ? ratio : 1 - ratio;
  return PLOT_INSET + fromTop * (PLOT_SIZE - 2 * PLOT_INSET);
}

/**
 * Courbe d'un seul tenant : un graphique n'a jamais de trou. Les valeurs absentes ont
 * déjà été remplacées (arrêt à 0) ou sont sautées : la ligne relie leurs voisines.
 */
export function plotRuns(
  points: ChartPoint[],
  values: (number | null)[],
  scale: PlotScale,
): PlotPoint[][] {
  const run: PlotPoint[] = [];
  points.forEach((point, index) => {
    const value = values[index] ?? null;
    if (value === null || !Number.isFinite(point.meters)) return;
    run.push([round2(scale.x(point.meters)), round2(scale.y(value))]);
  });
  return run.length > 0 ? [run] : [];
}

/**
 * Valeur tracée à l'arrêt (vitesse sous 0,5 m/s ou seau sans temps) : 0 km/h, ou le bas
 * de l'axe de l'allure (le plus lent). L'altitude manquante n'est pas remplacée : 0 m
 * serait faux, la courbe relie les altitudes connues.
 */
function stoppedValue(spec: ChartSpec, domain: ChartDomain): number | null {
  if (spec.kind === "speed") return 0;
  if (spec.kind === "pace") return domain.max;
  return null;
}

/** Morceaux d'au moins deux points : un point isolé ne trace rien. */
const drawableRuns = (runs: PlotPoint[][]) =>
  runs.filter((run) => run.length >= 2);

const lineTo = ([x, y]: PlotPoint) => `L${x} ${y}`;

/** Chemin SVG de la courbe, un sous-chemin par morceau continu. */
export function linePath(runs: PlotPoint[][]): string {
  return drawableRuns(runs)
    .map(([[x, y], ...rest]) => `M${x} ${y}${rest.map(lineTo).join("")}`)
    .join("");
}

/** Chemin SVG de l'aire sous la courbe, fermée sur le bas de la zone de tracé. */
export function areaPath(runs: PlotPoint[][]): string {
  return drawableRuns(runs)
    .map((run) => {
      const [firstX] = run[0];
      const [lastX] = run[run.length - 1];
      return `M${firstX} ${PLOT_SIZE}${run.map(lineTo).join("")}L${lastX} ${PLOT_SIZE}Z`;
    })
    .join("");
}

/**
 * Indice de l'élément le plus proche d'une distance, par dichotomie sur des éléments
 * triés par distance (points des graphiques ou de la série) ; -1 sans élément.
 */
export function nearestIndexByMeters<T>(
  items: readonly T[],
  meters: number,
  metersOf: (item: T) => number,
): number {
  if (items.length === 0) return -1;

  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (metersOf(items[middle]) < meters) low = middle + 1;
    else high = middle;
  }

  const previous = low - 1;
  const closerToPrevious =
    previous >= 0 &&
    meters - metersOf(items[previous]) <= metersOf(items[low]) - meters;
  return closerToPrevious ? previous : low;
}

/** Plus grande distance des points des graphiques. */
export function chartLength(points: ChartPoint[]): number {
  return points.reduce(
    (longest, point) =>
      Number.isFinite(point.meters) ? Math.max(longest, point.meters) : longest,
    0,
  );
}

/**
 * Longueur de l'axe des distances. Les points sont au milieu de leurs seaux : la distance
 * totale de la sortie (le dernier point de sa série), quand elle est fournie, prolonge
 * l'axe jusqu'à la vraie fin. L'axe n'est jamais plus court que les points.
 */
export function axisLength(points: ChartPoint[], totalMeters?: number): number {
  const longest = chartLength(points);
  if (totalMeters === undefined || !Number.isFinite(totalMeters)) {
    return longest;
  }

  return Math.max(longest, totalMeters);
}

/** Bornes de l'axe des valeurs, la plus haute à l'écran d'abord. */
function valueTicks(domain: ChartDomain, spec: ChartSpec): AxisTick[] {
  return [domain.min, domain.max]
    .map((value) => ({
      position: yForValue(value, domain, spec.inverted),
      label: spec.formatTick(value),
    }))
    .sort((a, b) => a.position - b.position);
}

/** Modèle d'un graphique, ou null s'il n'a aucune valeur. */
function buildChart(
  points: ChartPoint[],
  spec: ChartSpec,
  totalMeters: number,
): ChartModel | null {
  const measured = points.map((point) =>
    Number.isFinite(point.meters) ? spec.valueOf(point) : null,
  );
  const domain = valueDomain(
    measured.filter((value): value is number => value !== null),
    spec.domain,
  );
  if (!domain) return null;

  const stopped = stoppedValue(spec, domain);
  const plotted = measured.map((value) => value ?? stopped);
  // La vitesse à l'arrêt se lit « 0,0 km/h » ; une allure à l'arrêt n'a pas de valeur.
  const values = spec.kind === "speed" ? plotted : measured;

  const runs = plotRuns(points, plotted, {
    x: (meters) => xForMeters(meters, totalMeters),
    y: (value) => yForValue(value, domain, spec.inverted),
  });
  return {
    spec,
    values,
    domain,
    ticks: valueTicks(domain, spec),
    linePath: linePath(runs),
    areaPath: spec.kind === "altitude" ? areaPath(runs) : null,
  };
}

/**
 * Graphiques à afficher, sur un axe des distances commun (voir `axisLength`) ; un
 * graphique sans valeur est omis, et rien n'est tracé si les points n'ont pas de longueur.
 */
export function buildCharts(
  points: ChartPoint[],
  activityType: string,
  totalMeters?: number,
): ChartModel[] {
  if (chartLength(points) <= 0) return [];

  const axisMeters = axisLength(points, totalMeters);
  return chartSpecs(activityType).flatMap((spec) => {
    const chart = buildChart(points, spec, axisMeters);
    return chart ? [chart] : [];
  });
}

/** Début, milieu et fin de l'axe des distances. */
export function distanceTicks(totalMeters: number): AxisTick[] {
  return [0, 0.5, 1].map((ratio) => ({
    position: ratio * PLOT_SIZE,
    label: formatAxisDistance(ratio * totalMeters),
  }));
}

/** Valeurs des graphiques au point le plus proche de la distance du curseur. */
export function readCursor(
  charts: ChartModel[],
  points: ChartPoint[],
  meters: number,
): CursorReading[] {
  const index = nearestIndexByMeters(points, meters, (point) => point.meters);

  return charts.map(({ spec, values, domain }) => {
    const value = index >= 0 ? (values[index] ?? null) : null;
    return {
      spec,
      value,
      y: value === null ? null : yForValue(value, domain, spec.inverted),
    };
  });
}

/** Lecture du curseur en toutes lettres : « 2,45 km, altitude 125 m, allure 5'12"/km ». */
export function describeCursor(
  meters: number,
  readings: CursorReading[],
): string {
  const measures = readings.flatMap(({ spec, value }) =>
    value === null ? [] : [`${spec.spokenName} ${spec.formatReading(value)}`],
  );
  return [formatCursorDistance(meters), ...measures].join(", ");
}
