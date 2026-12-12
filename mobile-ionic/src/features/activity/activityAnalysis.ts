import type {
  ActivitySeries,
  SeriesPoint,
} from "../../services/activitySeries";
import {
  trackElevation,
  type ElevationTracker,
} from "../../services/elevationGain";

/** Longueur d'un passage complet. */
const SPLIT_METERS = 1000;

/** Un reste final plus court n'est pas affiché : ce ne serait qu'un écart d'arrondi. */
const MIN_REMAINDER_METERS = 0.5;

/** Durée minimale d'une fenêtre de vitesse maximale : un pic isolé du GPS s'y dilue. */
const MAX_SPEED_WINDOW_SECONDS = 10;

const MAX_CHART_POINTS = 300;

/** En dessous, le joueur est arrêté : le graphique n'affiche ni allure ni vitesse. */
const STOPPED_METERS_PER_SECOND = 0.5;

const BEST_EFFORT_SPORTS: readonly string[] = ["run", "trail"];

const BEST_EFFORT_DISTANCES = [
  { meters: 400, label: "400 m" },
  { meters: 1000, label: "1 km" },
  { meters: 5000, label: "5 km" },
  { meters: 10_000, label: "10 km" },
  { meters: 21_097.5, label: "Semi-marathon" },
  { meters: 42_195, label: "Marathon" },
];

/** Passage d'un kilomètre, ou reste final plus court. */
export interface ActivitySplit {
  /** Numéro du passage à partir de 1 (« Km 3 ») ; le reste final prend le numéro suivant. */
  index: number;
  /** 1000 pour un kilomètre complet, sinon la longueur du reste final. */
  meters: number;
  /** Temps actif du passage, pauses exclues. */
  seconds: number;
  /**
   * Altitude à la fin du passage moins altitude à son début, interpolées aux frontières.
   * null si l'une des deux est inconnue.
   */
  altitudeDeltaMeters: number | null;
  /** Kilomètre complet le plus rapide, repéré à partir de deux kilomètres complets. */
  isFastest: boolean;
}

/** Altitudes de la sortie. Le D+ vient de l'enregistrement ; le D− est calculé ici. */
export interface ActivityElevation {
  /** D− : pertes de plus de 0,5 m, arrondies et cumulées dans chaque portion (règle du D+). */
  lossMeters: number;
  minMeters: number;
  maxMeters: number;
}

/** Meilleur temps sur une distance de référence, où qu'il soit dans la sortie. */
export interface ActivityBestEffort {
  meters: number;
  /** Libellé affiché : « 400 m », « 1 km », « Semi-marathon »… */
  label: string;
  /** Temps actif, pauses exclues. */
  seconds: number;
}

/** Point commun aux graphiques d'altitude et d'allure, sur l'axe des distances. */
export interface ActivityChartPoint {
  /** Distance cumulée au milieu du seau, sur le même axe que la série. */
  meters: number;
  /** Altitude moyenne des points du seau, null sans altitude. */
  altitudeMeters: number | null;
  /** Vitesse moyenne du seau, null à l'arrêt (moins de 0,5 m/s) ou sans temps. */
  speedMetersPerSecond: number | null;
  /** Indice de la portion dans la série : la courbe se coupe quand il change. */
  portion: number;
}

/** Ce que le détail d'une sortie affiche, calculé une fois depuis sa série. */
export interface ActivityAnalysis {
  /** Tous les points ont un temps (faux pour une série vide). */
  hasTiming: boolean;
  /** Passages par kilomètre ; vide sans temps. */
  splits: ActivitySplit[];
  /** null si aucun point n'a d'altitude. */
  elevation: ActivityElevation | null;
  /**
   * Vitesse maximale lissée sur une fenêtre de 10 s au moins dans une même portion ;
   * null sans temps ou si aucune portion ne dure 10 s.
   */
  maxSpeedMetersPerSecond: number | null;
  /** Course et trail seulement, pour chaque distance couverte ; vide sans temps. */
  bestEfforts: ActivityBestEffort[];
  /**
   * 300 points au plus, par seaux de distance, jamais à cheval sur deux portions
   * (une série de plus de 300 portions garde un point par portion). Vide sans distance.
   */
  chart: ActivityChartPoint[];
}

/**
 * Points chronométrés de la série, à plat. Les cumuls sont recomptés de pas en pas dans
 * chaque portion : le premier point d'une portion reprend ceux du point précédent, si
 * bien qu'un pas d'une portion à la suivante ne compte ni temps ni distance.
 */
interface Timeline {
  seconds: Float64Array;
  meters: Float64Array;
  altitudes: (number | null)[];
  /** Indice dans la série de la portion de chaque point. */
  portions: Int32Array;
}

/** Seau de graphique en cours : des points consécutifs d'une même portion. */
interface ChartBucket {
  key: number;
  portion: number;
  /** Point précédant le seau dans la portion : ses pas partent de là. */
  fromMeters: number;
  fromSeconds: number | null;
  toMeters: number;
  toSeconds: number | null;
  altitudeSum: number;
  altitudeCount: number;
}

/**
 * Analyse le détail d'une sortie depuis sa série, en temps linéaire : passages, D−,
 * altitudes extrêmes, vitesse maximale, meilleurs efforts et graphiques. Une sortie
 * sans temps n'a ni passages, ni allure, ni meilleurs efforts.
 */
export function analyzeSeries(
  series: ActivitySeries,
  activityType: string,
): ActivityAnalysis {
  const timeline = timelineOf(series);
  const hasBestEfforts = BEST_EFFORT_SPORTS.includes(activityType);

  return {
    hasTiming: timeline !== null,
    splits: timeline ? splitsOf(timeline) : [],
    elevation: elevationOf(series),
    maxSpeedMetersPerSecond: timeline ? maxSpeedOf(timeline) : null,
    bestEfforts: timeline && hasBestEfforts ? bestEffortsOf(timeline) : [],
    chart: chartOf(series, timeline !== null),
  };
}

/**
 * Série chronométrée à plat, ou null si un point n'a pas de temps ou si elle est vide.
 * Les tableaux sont alloués d'avance : la série peut compter des dizaines de milliers
 * de points.
 */
function timelineOf(series: ActivitySeries): Timeline | null {
  const pointCount = series.reduce(
    (count, portion) => count + portion.length,
    0,
  );
  if (pointCount === 0) return null;

  const timeline: Timeline = {
    seconds: new Float64Array(pointCount),
    meters: new Float64Array(pointCount),
    altitudes: new Array<number | null>(pointCount).fill(null),
    portions: new Int32Array(pointCount),
  };
  let seconds = 0;
  let meters = 0;
  let next = 0;

  for (let portionIndex = 0; portionIndex < series.length; portionIndex += 1) {
    const portion = series[portionIndex];
    let previousSeconds = 0;
    let previousMeters = 0;

    for (let index = 0; index < portion.length; index += 1) {
      const point = portion[index];
      const pointSeconds = point[0];
      if (pointSeconds === null) return null;

      // Un temps ou une distance qui recule ne compte pas.
      if (index > 0 && pointSeconds > previousSeconds) {
        seconds += pointSeconds - previousSeconds;
      }
      if (index > 0 && point[1] > previousMeters) {
        meters += point[1] - previousMeters;
      }
      previousSeconds = pointSeconds;
      previousMeters = point[1];

      timeline.seconds[next] = seconds;
      timeline.meters[next] = meters;
      timeline.altitudes[next] = point[2];
      timeline.portions[next] = portionIndex;
      next += 1;
    }
  }

  return timeline;
}

/** Altitude interpolée entre deux points, null si l'une des deux manque. */
function interpolateAltitude(
  from: number | null,
  to: number | null,
  fraction: number,
): number | null {
  return from === null || to === null ? null : from + (to - from) * fraction;
}

/**
 * Passages par kilomètre, de pas en pas : un pas coupé par une frontière de 1000 m
 * partage son temps au prorata de la distance. La pause entre deux portions ne compte
 * pas. Un point sans altitude reprend la dernière connue.
 */
function splitsOf({ seconds, meters, altitudes }: Timeline): ActivitySplit[] {
  const splits: ActivitySplit[] = [];
  let splitMeters = 0;
  let splitSeconds = 0;
  let altitude = altitudes[0];
  let startAltitude = altitude;

  const closeSplit = (
    length: number,
    duration: number,
    endAltitude: number | null,
  ) => {
    const altitudeDeltaMeters =
      startAltitude === null || endAltitude === null
        ? null
        : endAltitude - startAltitude;
    splits.push({
      index: splits.length + 1,
      meters: length,
      seconds: duration,
      altitudeDeltaMeters,
      isFastest: false,
    });
    startAltitude = endAltitude;
  };

  for (let index = 1; index < meters.length; index += 1) {
    const previousAltitude = altitude;
    altitude = altitudes[index] ?? altitude;
    const distance = meters[index] - meters[index - 1];
    const duration = seconds[index] - seconds[index - 1];

    // Mètres du pas déjà comptés dans les passages fermés pendant ce pas.
    let covered = 0;
    while (splitMeters + distance - covered >= SPLIT_METERS) {
      const toBoundary = SPLIT_METERS - splitMeters;
      covered += toBoundary;
      closeSplit(
        SPLIT_METERS,
        splitSeconds + (duration * toBoundary) / distance,
        interpolateAltitude(previousAltitude, altitude, covered / distance),
      );
      splitMeters = 0;
      splitSeconds = 0;
    }

    const rest = distance - covered;
    splitMeters += rest;
    splitSeconds += distance > 0 ? (duration * rest) / distance : duration;
  }

  if (splitMeters >= MIN_REMAINDER_METERS) {
    closeSplit(splitMeters, splitSeconds, altitude);
  }

  markFastest(splits);
  return splits;
}

/** Repère le kilomètre complet le plus rapide, s'il y en a au moins deux. */
function markFastest(splits: ActivitySplit[]): void {
  const complete = splits.filter(
    (split) => split.meters === SPLIT_METERS && split.seconds > 0,
  );
  if (complete.length < 2) return;

  const fastest = complete.reduce((best, split) =>
    split.seconds < best.seconds ? split : best,
  );
  fastest.isFastest = true;
}

/**
 * D− et altitudes extrêmes. Le D− suit la règle du D+ de l'enregistrement
 * (`trackElevation`, dans chaque portion) : altitude lissée, puis seuil de 2 m.
 */
function elevationOf(series: ActivitySeries): ActivityElevation | null {
  let lossMeters = 0;
  let minMeters = Infinity;
  let maxMeters = -Infinity;

  for (const portion of series) {
    let tracker: ElevationTracker | null = null;

    for (let index = 0; index < portion.length; index += 1) {
      const altitude = portion[index][2];
      if (altitude === null) continue;

      // Sans temps connu, le point compte comme simultané au précédent.
      const seconds = portion[index][0] ?? tracker?.seconds ?? 0;
      const step = trackElevation(tracker, altitude, seconds);
      lossMeters += Math.round(step.lossMeters);
      tracker = step.tracker;
      minMeters = Math.min(minMeters, altitude);
      maxMeters = Math.max(maxMeters, altitude);
    }
  }

  return minMeters <= maxMeters ? { lossMeters, minMeters, maxMeters } : null;
}

/**
 * Vitesse maximale lissée : depuis chaque point, la vitesse moyenne jusqu'au premier point
 * situé 10 s plus loin, s'il est dans la même portion. Les deux bornes ne font
 * qu'avancer : O(n).
 */
function maxSpeedOf({ seconds, meters, portions }: Timeline): number | null {
  let fastest: number | null = null;
  let end = 0;

  for (let start = 0; start < seconds.length; start += 1) {
    end = Math.max(end, start + 1);
    while (
      end < seconds.length &&
      seconds[end] - seconds[start] < MAX_SPEED_WINDOW_SECONDS
    ) {
      end += 1;
    }
    if (end >= seconds.length) break;
    if (portions[end] !== portions[start]) continue;

    const speed =
      (meters[end] - meters[start]) / (seconds[end] - seconds[start]);
    if (fastest === null || speed > fastest) fastest = speed;
  }

  return fastest;
}

/**
 * Meilleurs efforts sur les distances que la sortie couvre. Une fenêtre peut enjamber une
 * pause : son temps ne compte pas, comme pour les passages.
 */
function bestEffortsOf(timeline: Timeline): ActivityBestEffort[] {
  const coveredMeters = timeline.meters[timeline.meters.length - 1];

  return BEST_EFFORT_DISTANCES.flatMap(({ meters, label }) => {
    if (meters > coveredMeters) return [];
    const seconds = fastestSeconds(timeline, meters);
    return seconds === null ? [] : [{ meters, label, seconds }];
  });
}

/** Temps interpolé à `position` mètres, entre le point `lower` et le suivant. */
function secondsAt(
  { seconds, meters }: Timeline,
  lower: number,
  position: number,
): number {
  const share =
    (position - meters[lower]) / (meters[lower + 1] - meters[lower]);
  return seconds[lower] + (seconds[lower + 1] - seconds[lower]) * share;
}

/**
 * Temps le plus court pour parcourir `length` mètres. La durée d'une fenêtre glissante est
 * linéaire entre deux positions où l'un de ses bords tombe sur un point : chaque point est
 * donc essayé comme fin (début interpolé), puis comme début (fin interpolée), en O(n).
 * Un début reprend le dernier passage à sa distance, une fin le premier. Une durée nulle
 * n'est pas un effort : null si aucune fenêtre n'a de durée.
 */
function fastestSeconds(timeline: Timeline, length: number): number | null {
  const { seconds, meters } = timeline;
  const lastIndex = meters.length - 1;
  let best = Infinity;

  let start = 0;
  for (let end = 0; end <= lastIndex; end += 1) {
    const from = meters[end] - length;
    if (from < meters[0]) continue;

    while (start < lastIndex && meters[start + 1] <= from) start += 1;
    const departure =
      meters[start] === from
        ? seconds[start]
        : secondsAt(timeline, start, from);
    const duration = seconds[end] - departure;
    if (duration > 0 && duration < best) best = duration;
  }

  let finish = 0;
  for (let begin = 0; begin <= lastIndex; begin += 1) {
    const to = meters[begin] + length;
    if (to > meters[lastIndex]) break;

    while (finish < lastIndex && meters[finish] < to) finish += 1;
    const arrival =
      meters[finish] === to
        ? seconds[finish]
        : secondsAt(timeline, finish - 1, to);
    const duration = arrival - seconds[begin];
    if (duration > 0 && duration < best) best = duration;
  }

  return Number.isFinite(best) ? best : null;
}

/**
 * Données des graphiques : des seaux de même largeur sur la distance de la série, coupés
 * à chaque changement de portion. Chaque portion pouvant ouvrir un seau de plus, la
 * largeur est calculée pour rester sous 300 points.
 */
function chartOf(
  series: ActivitySeries,
  hasTiming: boolean,
): ActivityChartPoint[] {
  const filled = series.filter((portion) => portion.length > 0);
  const startMeters = filled[0]?.[0][1] ?? 0;
  const totalMeters = (filled.at(-1)?.at(-1)?.[1] ?? 0) - startMeters;
  if (!(totalMeters > 0)) return [];

  const bucketCount = Math.max(1, MAX_CHART_POINTS - (filled.length - 1));
  const keyOf = (meters: number) =>
    Math.min(
      bucketCount - 1,
      Math.floor(((meters - startMeters) / totalMeters) * bucketCount),
    );

  const chart: ActivityChartPoint[] = [];
  for (let portionIndex = 0; portionIndex < series.length; portionIndex += 1) {
    const portion = series[portionIndex];
    let bucket: ChartBucket | null = null;

    for (let index = 0; index < portion.length; index += 1) {
      const point = portion[index];
      const key = keyOf(point[1]);
      if (bucket === null || bucket.key !== key) {
        if (bucket !== null) chart.push(toChartPoint(bucket, hasTiming));
        const origin = index > 0 ? portion[index - 1] : point;
        bucket = openBucket(key, portionIndex, origin);
      }
      addToBucket(bucket, point);
    }

    if (bucket !== null) chart.push(toChartPoint(bucket, hasTiming));
  }

  return chart;
}

/** Ouvre un seau à partir du point qui précède son premier point dans la portion. */
function openBucket(
  key: number,
  portion: number,
  origin: SeriesPoint,
): ChartBucket {
  return {
    key,
    portion,
    fromMeters: origin[1],
    fromSeconds: origin[0],
    toMeters: origin[1],
    toSeconds: origin[0],
    altitudeSum: 0,
    altitudeCount: 0,
  };
}

function addToBucket(bucket: ChartBucket, point: SeriesPoint): void {
  bucket.toMeters = point[1];
  bucket.toSeconds = point[0];

  const altitude = point[2];
  if (altitude === null) return;
  bucket.altitudeSum += altitude;
  bucket.altitudeCount += 1;
}

function toChartPoint(
  bucket: ChartBucket,
  hasTiming: boolean,
): ActivityChartPoint {
  return {
    meters: (bucket.fromMeters + bucket.toMeters) / 2,
    altitudeMeters:
      bucket.altitudeCount > 0
        ? bucket.altitudeSum / bucket.altitudeCount
        : null,
    speedMetersPerSecond: hasTiming ? bucketSpeed(bucket) : null,
    portion: bucket.portion,
  };
}

/** Vitesse moyenne des pas du seau, null à l'arrêt ou sans pas chronométré. */
function bucketSpeed(bucket: ChartBucket): number | null {
  const { fromMeters, fromSeconds, toMeters, toSeconds } = bucket;
  if (fromSeconds === null || toSeconds === null || toSeconds <= fromSeconds) {
    return null;
  }

  const speed = (toMeters - fromMeters) / (toSeconds - fromSeconds);
  return speed < STOPPED_METERS_PER_SECOND ? null : speed;
}
