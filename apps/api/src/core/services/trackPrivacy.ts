/**
 * Carte des sorties vue par les abonnés (#120) : le départ et l'arrivée disparaissent dans
 * un disque masqué, calculé par le serveur avant tout envoi.
 *
 * Les bouts visibles du tracé sont tous sur le bord du disque : deux ou trois sorties
 * suffisent à retrouver ce cercle et son centre. D'où un disque décalé, d'un décalage qui
 * varie continûment :
 * - centré sur le départ, il le désignerait ;
 * - décalé au hasard à chaque sortie, il se moyenne : vingt sorties parties du même endroit
 *   font retomber la moyenne des centres sur cet endroit ;
 * - décalé par zones, il saute à leur frontière : un départ à quelques mètres d'une frontière
 *   connue donnerait deux centres selon la sortie, et le départ serait sur cette frontière ;
 * - décalé sans minimum, il tombe parfois à quelques mètres du départ, et son centre
 *   retrouvé désigne alors presque la porte.
 * Le décalage, entre R/4 et R/2, vient donc d'un champ continu propre au joueur et au rayon
 * (`centerOffset`) : deux départs voisins ont presque le même, d'une sortie à l'autre.
 * Retrouver le cercle ne rend que son centre : le départ est sur un anneau de R/4 à R/2
 * autour de lui, dans une direction inconnue. Le disque a pour rayon R, fixe (un rayon qui
 * suivrait le décalage en donnerait la longueur) : depuis le départ, la partie cachée va de
 * R/2 à 3R/2 selon la direction, environ R en moyenne, la distance choisie par le joueur
 * (#210). Aucun point visible n'est à moins de R/2 du départ.
 *
 * Limites, notées dans docs/dossier-rgpd.md : la distance totale moins la partie visible
 * donne la longueur cachée, et un départ connu de tous tout près (une course officielle)
 * y révèle à peu près le décalage.
 */
import { createHmac } from 'node:crypto';
import type { CoordinatePair } from '../entities/activity.js';
import type { TrackPrivacy } from '../entities/player.js';
import type { ActivitySeries, SeriesPoint } from './activitySeries.js';
import { simplifyLine } from './trackSimplification.js';

/** Points gardés au plus dans la vignette d'une sortie, avant découpage. */
export const THUMBNAIL_MAX_POINTS = 200;
/**
 * Rayon du disque masqué, en multiple du rayon choisi : la partie cachée depuis le départ
 * couvre environ la distance choisie (#210). Le double cachait trois fois ce qui était
 * annoncé dans certaines directions.
 */
export const MASK_RADIUS_RATIO = 1;
/** Décalage maximal du centre, en multiple du rayon choisi. */
export const MASK_OFFSET_RATIO = 0.5;
/** Décalage minimal du centre : le cercle retrouvé ne désigne jamais les abords du départ. */
export const MASK_MIN_OFFSET_RATIO = 0.25;
/**
 * Version de ces proportions, enregistrée avec le tracé public de chaque parcours : un tracé
 * d'une autre version est recalculé au démarrage de l'API (`refreshPublicTraces`).
 * 1 : disque de 2 R décalé de R/2 à R (#120) ; 2 : disque de R décalé de R/4 à R/2 (#210).
 * Elle entre aussi dans le tirage du champ de décalage (`nodeTurns`) : avec le même tirage,
 * le décalage de la version 2 vaudrait exactement la moitié de celui de la version 1, et qui
 * aurait retrouvé l'ancien centre C1 et le nouveau C2 lirait le départ en 2·C2 − C1.
 */
export const MASK_GEOMETRY_VERSION = 2;
/** En dessous de cette longueur visible, l'abonné ne reçoit aucune carte. */
export const MIN_VISIBLE_METERS = 200;
/**
 * Morceau visible plus court : retiré. Un tracé qui longe le bord d'un disque y entre et en
 * sort, et laisserait des tirets de quelques mètres qui hachent la carte sans rien montrer.
 */
export const MIN_PIECE_METERS = 100;

/**
 * Maille du champ de décalage, en degrés : environ 2,2 km sur 2,2 km en France. Une maille
 * fixe en degrés garde le champ continu partout, au prix d'une largeur qui varie avec la
 * latitude.
 */
const FIELD_LATITUDE_STEP = 0.02;
const FIELD_LONGITUDE_STEP = 0.03;
/**
 * Valeurs tirées aux nœuds du champ, en tours (de 0 à 4). Assez grandes pour qu'entre deux
 * nœuds l'angle et la distance restent uniformes (à 3 % près, mesuré sur 120 000 graines),
 * assez petites pour qu'un départ décalé de 30 m ne change le centre que de quelques mètres.
 */
const FIELD_TURNS = 4;
const EARTH_RADIUS_METERS = 6_371_000;
const RAD = Math.PI / 180;
const UINT32_RANGE = 2 ** 32;

/** Rayon choisi et graine du joueur : tout ce que demande le tirage d'un disque. */
export interface MaskSettings {
  maskMeters: number;
  seed: string;
}

/** Zone masquée : aucun point visible ne s'y trouve. */
export interface MaskDisc {
  center: CoordinatePair;
  radiusMeters: number;
}

/** La carte est-elle montrée aux abonnés ? Sans réglage, elle reste cachée. */
export function sharesTrack(privacy: TrackPrivacy | undefined): privacy is TrackPrivacy {
  return privacy?.visibility === 'followers';
}

// ---------------------------------------------------------------------------
// Disques
// ---------------------------------------------------------------------------

/**
 * Valeurs d'un nœud du champ, en tours : l'une pour l'angle, l'autre pour la distance. La
 * version des proportions fait partie du message : chaque version a son propre champ, sans
 * lien avec le précédent (voir `MASK_GEOMETRY_VERSION`).
 */
function nodeTurns(seed: string, maskMeters: number, column: number, row: number): [number, number] {
  const digest = createHmac('sha256', seed)
    .update(`v${MASK_GEOMETRY_VERSION}:${maskMeters}:${column}:${row}`)
    .digest();
  return [
    (digest.readUInt32BE(0) / UINT32_RANGE) * FIELD_TURNS,
    (digest.readUInt32BE(4) / UINT32_RANGE) * FIELD_TURNS,
  ];
}

/** Champ au point : interpolation bilinéaire des quatre nœuds de sa maille, donc continue. */
function fieldTurns(seed: string, maskMeters: number, [longitude, latitude]: CoordinatePair): [number, number] {
  const x = longitude / FIELD_LONGITUDE_STEP;
  const y = latitude / FIELD_LATITUDE_STEP;
  const column = Math.floor(x);
  const row = Math.floor(y);
  const fx = x - column;
  const fy = y - row;
  const corners: [number, number, number][] = [
    [0, 0, (1 - fx) * (1 - fy)],
    [1, 0, fx * (1 - fy)],
    [0, 1, (1 - fx) * fy],
    [1, 1, fx * fy],
  ];

  let angleTurns = 0;
  let distanceTurns = 0;
  for (const [dColumn, dRow, weight] of corners) {
    const [angle, distance] = nodeTurns(seed, maskMeters, column + dColumn, row + dRow);
    angleTurns += weight * angle;
    distanceTurns += weight * distance;
  }
  return [angleTurns, distanceTurns];
}

const fraction = (value: number) => value - Math.floor(value);
/** Dent de scie repliée : continue, et uniforme sur [0, 1] si la fraction de `value` l'est. */
const triangle = (value: number) => 1 - Math.abs(2 * fraction(value) - 1);

/**
 * Décalage du centre, en mètres vers l'est et vers le nord : réparti uniformément dans
 * l'anneau de R/4 à R/2 pour une graine inconnue, et continu d'un point au suivant. L'angle
 * fait des tours entiers sans saut ; la distance passe par `triangle`, qui ne saute pas
 * non plus. Un autre rayon donne un autre champ : comparer deux réglages ne révèle pas le
 * départ.
 */
function centerOffset(seed: string, end: CoordinatePair, maskMeters: number): [east: number, north: number] {
  const [angleTurns, distanceTurns] = fieldTurns(seed, maskMeters, end);
  const angle = fraction(angleTurns) * 2 * Math.PI;
  // Uniforme en surface entre les deux rayons : r² suit linéairement `triangle`.
  const inner = (MASK_MIN_OFFSET_RATIO / MASK_OFFSET_RATIO) ** 2;
  const distance = MASK_OFFSET_RATIO * maskMeters * Math.sqrt(inner + (1 - inner) * triangle(distanceTurns));
  return [distance * Math.cos(angle), distance * Math.sin(angle)];
}

function displaced([longitude, latitude]: CoordinatePair, [east, north]: [number, number]): CoordinatePair {
  return [
    longitude + east / (EARTH_RADIUS_METERS * Math.cos(latitude * RAD)) / RAD,
    latitude + north / EARTH_RADIUS_METERS / RAD,
  ];
}

/** Disque masqué autour d'une extrémité de la sortie ; aucun avec un rayon de 0. */
export function maskDisc(end: CoordinatePair, privacy: MaskSettings): MaskDisc | null {
  if (privacy.maskMeters <= 0) return null;
  const offset = centerOffset(privacy.seed, end, privacy.maskMeters);
  return {
    center: displaced(end, offset),
    radiusMeters: MASK_RADIUS_RATIO * privacy.maskMeters,
  };
}

/**
 * Disques des extrémités données : départ et arrivée du tracé, et ceux de l'enregistrement
 * quand ils en diffèrent. Deux extrémités identiques ne donnent qu'un disque.
 */
export function maskDiscs(ends: CoordinatePair[], privacy: MaskSettings): MaskDisc[] {
  const distinct = ends.filter(
    (end, index) => ends.findIndex(([longitude, latitude]) => longitude === end[0] && latitude === end[1]) === index,
  );
  return distinct.map((end) => maskDisc(end, privacy)).filter((disc) => disc !== null);
}

// ---------------------------------------------------------------------------
// Géométrie : projection locale autour du centre de chaque disque
// ---------------------------------------------------------------------------

type Point = [x: number, y: number];

/** Projection équirectangulaire centrée sur `origin`, en mètres : affine en longitude et latitude. */
function projectFrom(origin: CoordinatePair): (coordinate: CoordinatePair) => Point {
  const scale = EARTH_RADIUS_METERS * RAD;
  const cosine = Math.cos(origin[1] * RAD);
  return ([longitude, latitude]) => [
    (longitude - origin[0]) * scale * cosine,
    (latitude - origin[1]) * scale,
  ];
}

function isInside(point: CoordinatePair, discs: MaskDisc[]): boolean {
  return discs.some((disc) => {
    const [x, y] = projectFrom(disc.center)(point);
    return Math.hypot(x, y) < disc.radiusMeters;
  });
}

/**
 * Parties du segment [a, b] à l'intérieur des disques, en fractions du segment, triées et
 * fusionnées. La projection est affine : une fraction désigne le même point dans chacune.
 */
function hiddenIntervals(a: CoordinatePair, b: CoordinatePair, discs: MaskDisc[]): [number, number][] {
  const intervals: [number, number][] = [];
  for (const disc of discs) {
    const project = projectFrom(disc.center);
    const [ax, ay] = project(a);
    const [bx, by] = project(b);
    const dx = bx - ax;
    const dy = by - ay;
    const quadratic = dx * dx + dy * dy;
    const linear = 2 * (ax * dx + ay * dy);
    const constant = ax * ax + ay * ay - disc.radiusMeters ** 2;

    if (quadratic === 0) {
      if (constant < 0) intervals.push([0, 1]);
      continue;
    }
    const discriminant = linear * linear - 4 * quadratic * constant;
    if (discriminant <= 0) continue;
    const root = Math.sqrt(discriminant);
    const from = Math.max(0, (-linear - root) / (2 * quadratic));
    const to = Math.min(1, (-linear + root) / (2 * quadratic));
    if (from < to) intervals.push([from, to]);
  }

  intervals.sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
    else merged.push([...interval]);
  }
  return merged;
}

/** Complément des parties cachées : les morceaux visibles du segment, en fractions. */
function visibleIntervals(a: CoordinatePair, b: CoordinatePair, discs: MaskDisc[]): [number, number][] {
  const visible: [number, number][] = [];
  let cursor = 0;
  for (const [from, to] of hiddenIntervals(a, b, discs)) {
    if (from > cursor) visible.push([cursor, from]);
    cursor = Math.max(cursor, to);
  }
  if (cursor < 1) visible.push([cursor, 1]);
  return visible;
}

function pointAt(a: CoordinatePair, b: CoordinatePair, fraction: number): CoordinatePair {
  if (fraction <= 0) return a;
  if (fraction >= 1) return b;
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction];
}

/** Longueur totale de morceaux de tracé, en mètres. */
function piecesMeters(pieces: CoordinatePair[][]): number {
  return pieces.reduce((total, piece) => total + lengthMeters(piece), 0);
}

function lengthMeters(piece: CoordinatePair[]): number {
  let total = 0;
  for (let i = 1; i < piece.length; i++) {
    const [x, y] = projectFrom(piece[i - 1])(piece[i]);
    total += Math.hypot(x, y);
  }
  return total;
}

// ---------------------------------------------------------------------------
// Masquage d'un tracé et d'une série
// ---------------------------------------------------------------------------

/**
 * Morceaux d'un tracé situés hors des disques, coupés exactement au bord de chaque disque.
 * Un passage dans un disque au milieu de la sortie est retiré lui aussi, comme un morceau de
 * moins de {@link MIN_PIECE_METERS}. Un tracé allégé doit l'être avant ce découpage : un
 * raccourci tracé après pourrait traverser un disque.
 */
export function clipTrack(portions: CoordinatePair[][], discs: MaskDisc[]): CoordinatePair[][] {
  const pieces: CoordinatePair[][] = [];
  let current: CoordinatePair[] = [];
  const flush = () => {
    if (current.length >= 2 && lengthMeters(current) >= MIN_PIECE_METERS) pieces.push(current);
    current = [];
  };

  for (const portion of portions) {
    flush();
    for (let i = 1; i < portion.length; i++) {
      const a = portion[i - 1];
      const b = portion[i];
      for (const [from, to] of visibleIntervals(a, b, discs)) {
        // Un morceau qui ne part pas du début du segment suit une partie cachée.
        if (from > 0 || current.length === 0) {
          flush();
          current.push(pointAt(a, b, from));
        }
        current.push(pointAt(a, b, to));
        if (to < 1) flush();
      }
    }
  }
  flush();
  return pieces;
}

const positionOf = (point: SeriesPoint): CoordinatePair | null =>
  point[4] === null || point[5] === null ? null : [point[4], point[5]];

const sumOrNull = (total: number | null, current: number | null, previous: number | null) =>
  total === null || current === null || previous === null ? null : total + current - previous;

/**
 * Série vue par un abonné : seuls les points hors des disques restent, et une portion se
 * coupe dès qu'un point ou un segment touche un disque. Le temps et la distance repartent
 * de zéro au premier point visible et ne comptent que la partie visible, une partie cachée
 * valant une pause : la distance cumulée ne doit pas révéler la longueur masquée. Un morceau
 * de moins de {@link MIN_PIECE_METERS} est retiré comme une partie cachée.
 */
export function maskSeries(series: ActivitySeries, discs: MaskDisc[]): ActivitySeries {
  const masked: ActivitySeries = [];
  let seconds: number | null = 0;
  let meters = 0;
  let current: SeriesPoint[] = [];
  let previous: SeriesPoint | null = null;
  /** Temps et distance au premier point du morceau en cours. */
  let pieceStart: { seconds: number | null; meters: number } | null = null;

  // Un morceau retiré ne compte ni temps ni distance : les suivants repartent de son début.
  const flush = () => {
    const first = current[0];
    const last = current[current.length - 1];
    if (current.length >= 2 && last[1] - first[1] >= MIN_PIECE_METERS) masked.push(current);
    else if (pieceStart !== null) ({ seconds, meters } = pieceStart);
    current = [];
    previous = null;
    pieceStart = null;
  };

  for (const portion of series) {
    flush();
    for (const point of portion) {
      const position = positionOf(point);
      if (position === null || isInside(position, discs)) {
        flush();
        continue;
      }

      const previousPosition = previous === null ? null : positionOf(previous);
      const continues =
        previous !== null &&
        previousPosition !== null &&
        hiddenIntervals(previousPosition, position, discs).length === 0;

      if (continues && previous !== null) {
        seconds = sumOrNull(seconds, point[0], previous[0]);
        meters += point[1] - previous[1];
      } else {
        flush();
      }

      const [, , altitude, speed, longitude, latitude] = point;
      if (current.length === 0) pieceStart = { seconds, meters };
      current.push([point[0] === null ? null : seconds, meters, altitude, speed, longitude, latitude]);
      previous = point;
    }
  }
  flush();
  return masked;
}

/** Longueur visible d'une série masquée, en mètres. */
export function seriesVisibleMeters(series: ActivitySeries): number {
  return series.reduce(
    (total, portion) => total + (portion.length > 0 ? portion[portion.length - 1][1] - portion[0][1] : 0),
    0,
  );
}

/** Morceaux visibles d'une série, en positions, pour dessiner la carte. */
export function seriesPositions(series: ActivitySeries): CoordinatePair[][] {
  return series
    .map((portion) => portion.flatMap((point) => {
      const position = positionOf(point);
      return position ? [position] : [];
    }))
    .filter((piece) => piece.length >= 2);
}

/** Au millionième de degré, soit le dixième de mètre. */
const roundPiece = (piece: CoordinatePair[]): CoordinatePair[] =>
  piece.map(([longitude, latitude]) => [Math.round(longitude * 1e6) / 1e6, Math.round(latitude * 1e6) / 1e6]);

/**
 * Vignette du fil : tracé allégé à {@link THUMBNAIL_MAX_POINTS} points puis découpé, arrondi
 * au dixième de mètre. `null` si la carte n'est pas partagée ou si la partie visible est
 * trop courte pour en valoir une.
 */
export function followerThumbnail(
  track: CoordinatePair[],
  privacy: TrackPrivacy | undefined,
): CoordinatePair[][] | null {
  if (!sharesTrack(privacy) || track.length < 2) return null;
  const discs = maskDiscs([track[0], track[track.length - 1]], privacy);
  const pieces = clipTrack([simplifyLine(track, THUMBNAIL_MAX_POINTS)], discs);
  return piecesMeters(pieces) < MIN_VISIBLE_METERS ? null : pieces.map(roundPiece);
}

// ---------------------------------------------------------------------------
// Bibliothèque de parcours
// ---------------------------------------------------------------------------

/**
 * Rayon masqué minimal d'un parcours communautaire, rendu public par l'application et non par
 * son auteur : un rayon de 0 à 100 m, choisi pour ses abonnés, n'y suffit pas. Un parcours
 * que l'auteur publie lui-même et masque prend le même (#213) : un autre rayon tirerait un
 * autre disque, et les cercles de deux rayons se croisent près du départ.
 */
export const LIBRARY_MIN_MASK_METERS = 200;

/** Rayon appliqué aux parcours communautaires créés par un joueur : le sien, 200 m au moins. */
export function libraryMaskMeters(maskMeters: number): number {
  return Math.max(LIBRARY_MIN_MASK_METERS, maskMeters);
}

/**
 * Morceaux d'un tracé de parcours hors des disques de son départ et de son arrivée, tirés
 * avec ce rayon tel quel et cette graine (rayon de 0 : tracé entier). Vide quand il reste
 * moins de {@link MIN_VISIBLE_METERS} visibles : le parcours n'est alors ni listé ni ouvert.
 * Le tracé reçu est déjà allégé (`simplifyTrack`) : aucun raccourci tracé après le
 * découpage ne traverse un disque.
 */
export function maskedRouteTrace(track: CoordinatePair[], privacy: MaskSettings): CoordinatePair[][] {
  if (track.length < 2) return [];
  const pieces = clipTrack([track], maskDiscs([track[0], track[track.length - 1]], privacy));
  return piecesMeters(pieces) < MIN_VISIBLE_METERS ? [] : pieces.map(roundPiece);
}

/**
 * Tracé public d'un parcours communautaire, créé par une sortie : graine de l'auteur et son
 * rayon, 200 m au moins. À partir de 200 m, ce sont les disques de sa carte : le parcours et
 * la carte ne laissent pas retrouver deux cercles différents autour du même départ.
 */
export function libraryRouteTrace(track: CoordinatePair[], founder: MaskSettings): CoordinatePair[][] {
  return maskedRouteTrace(track, { maskMeters: libraryMaskMeters(founder.maskMeters), seed: founder.seed });
}
