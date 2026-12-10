import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { CoordinatePair } from '../entities/activity.js';
import type { TrackPrivacy } from '../entities/player.js';
import { seriesFromCoordinates, type ActivitySeries } from './activitySeries.js';
import { distanceMeters } from './homeZone.js';
import {
  clipTrack,
  followerThumbnail,
  LIBRARY_MIN_MASK_METERS,
  libraryRouteTrace,
  MASK_OFFSET_RATIO,
  MASK_RADIUS_RATIO,
  maskDisc,
  maskDiscs,
  maskSeries,
  MIN_PIECE_METERS,
  MIN_VISIBLE_METERS,
  seriesPositions,
  seriesVisibleMeters,
  sharesTrack,
  THUMBNAIL_MAX_POINTS,
} from './trackPrivacy.js';

const HOME: CoordinatePair = [2.3522, 48.8566];
const EARTH_RADIUS_METERS = 6_371_000;
const RAD = Math.PI / 180;

const meters = (a: CoordinatePair, b: CoordinatePair) =>
  distanceMeters({ longitude: a[0], latitude: a[1] }, { longitude: b[0], latitude: b[1] });

/** Point situé à `east` et `north` mètres de `origin`. */
function moved([longitude, latitude]: CoordinatePair, east: number, north: number): CoordinatePair {
  return [
    longitude + east / (EARTH_RADIUS_METERS * Math.cos(latitude * RAD)) / RAD,
    latitude + north / EARTH_RADIUS_METERS / RAD,
  ];
}

/** Ligne droite depuis `origin`, un point tous les `step` mètres, dans la direction `angle` (rad). */
function straightLine(origin: CoordinatePair, angle: number, length: number, step = 10): CoordinatePair[] {
  return Array.from({ length: Math.floor(length / step) + 1 }, (_, i) =>
    moved(origin, Math.cos(angle) * i * step, Math.sin(angle) * i * step),
  );
}

/** Aller simple en ligne droite, puis retour par le même chemin : départ et arrivée confondus. */
function outAndBack(origin: CoordinatePair, angle: number, length: number): CoordinatePair[] {
  const out = straightLine(origin, angle, length);
  return [...out, ...out.slice(0, -1).reverse()];
}

/** Décalage du centre d'un disque par rapport à l'extrémité masquée, en mètres vers l'est et le nord. */
function offsetOf(disc: { center: CoordinatePair }, end: CoordinatePair): [east: number, north: number] {
  return [
    (disc.center[0] - end[0]) * RAD * EARTH_RADIUS_METERS * Math.cos(end[1] * RAD),
    (disc.center[1] - end[1]) * RAD * EARTH_RADIUS_METERS,
  ];
}

/** Centre du cercle qui passe par trois points (calcul plan, à quelques kilomètres de HOME). */
function circumcenter(points: CoordinatePair[]): CoordinatePair {
  const scale = EARTH_RADIUS_METERS * RAD;
  const [[ax, ay], [bx, by], [cx, cy]] = points.map(([longitude, latitude]) => [
    (longitude - HOME[0]) * scale * Math.cos(HOME[1] * RAD),
    (latitude - HOME[1]) * scale,
  ]);
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const x = ((ax ** 2 + ay ** 2) * (by - cy) + (bx ** 2 + by ** 2) * (cy - ay) + (cx ** 2 + cy ** 2) * (ay - by)) / d;
  const y = ((ax ** 2 + ay ** 2) * (cx - bx) + (bx ** 2 + by ** 2) * (ax - cx) + (cx ** 2 + cy ** 2) * (bx - ax)) / d;
  return moved(HOME, x, y);
}

const privacy = (maskMeters: TrackPrivacy['maskMeters'], seed = randomUUID()): TrackPrivacy => ({
  visibility: 'followers',
  maskMeters,
  seed,
});

describe('sharesTrack', () => {
  it('ne montre la carte que si le joueur la partage avec ses abonnés', () => {
    expect(sharesTrack(undefined)).toBe(false);
    expect(sharesTrack({ ...privacy(200), visibility: 'owner' })).toBe(false);
    expect(sharesTrack(privacy(200))).toBe(true);
  });
});

describe('maskDisc', () => {
  it("ne masque rien avec un rayon de 0", () => {
    expect(maskDisc(HOME, privacy(0))).toBeNull();
    expect(maskDiscs([HOME, HOME], privacy(0))).toEqual([]);
  });

  it('double le disque et en décale le centre de R/2 à R', () => {
    for (const maskMeters of [100, 200, 500, 1000] as const) {
      for (let i = 0; i < 50; i++) {
        const disc = maskDisc(HOME, privacy(maskMeters))!;
        expect(disc.radiusMeters).toBe(MASK_RADIUS_RATIO * maskMeters);
        expect(meters(disc.center, HOME)).toBeGreaterThanOrEqual(maskMeters / 2 - 0.01);
        expect(meters(disc.center, HOME)).toBeLessThanOrEqual(MASK_OFFSET_RATIO * maskMeters + 0.01);
      }
    }
  });

  it('décale presque du même vecteur deux départs voisins, même au coin de quatre mailles', () => {
    // 2,34° et 48,86° tombent sur des lignes du champ (mailles de 0,03° sur 0,02°).
    const corner: CoordinatePair = [2.34, 48.86];
    const starts = [moved(corner, -1, -1), moved(corner, 1, -1), moved(corner, -1, 1), moved(corner, 1, 1)];

    for (let i = 0; i < 100; i++) {
      const settings = privacy(200);
      const offsets = starts.map((start) => offsetOf(maskDisc(start, settings)!, start));
      for (const offset of offsets) {
        // Des zones fixes donneraient jusqu'à 400 m d'écart (deux décalages de R opposés).
        expect(Math.hypot(offset[0] - offsets[0][0], offset[1] - offsets[0][1])).toBeLessThan(10);
      }
    }
  });

  it("répartit le décalage uniformément dans l'anneau de R/2 à R, pour une graine inconnue", () => {
    const start = moved([2.355, 48.87], 0, 0);
    const samples = 3000;
    let squaredRadius = 0;
    let cosine = 0;
    let sine = 0;
    for (let i = 0; i < samples; i++) {
      const [east, north] = offsetOf(maskDisc(start, privacy(200))!, start);
      const radius = Math.hypot(east, north) / (MASK_OFFSET_RATIO * 200);
      squaredRadius += radius ** 2;
      cosine += east / Math.hypot(east, north);
      sine += north / Math.hypot(east, north);
    }

    // Uniforme dans l'anneau : r² uniforme entre 1/4 et 1, de moyenne 5/8, et aucune
    // direction privilégiée.
    expect(squaredRadius / samples).toBeCloseTo(0.625, 1);
    expect(Math.abs(cosine / samples)).toBeLessThan(0.06);
    expect(Math.abs(sine / samples)).toBeLessThan(0.06);
  });

  it("tire un décalage propre à chaque joueur", () => {
    const centers = new Set(
      Array.from({ length: 20 }, () => maskDisc(HOME, privacy(200))!.center.join(',')),
    );
    expect(centers.size).toBe(20);
  });

  it('change de décalage quand le rayon change, pour le même joueur', () => {
    const seed = randomUUID();
    const at200 = maskDisc(HOME, privacy(200, seed))!;
    const at500 = maskDisc(HOME, privacy(500, seed))!;

    // Même direction à une autre échelle, le départ se déduirait des deux centres.
    const direction = (center: CoordinatePair) => Math.atan2(center[1] - HOME[1], center[0] - HOME[0]);
    expect(direction(at200.center)).not.toBeCloseTo(direction(at500.center), 3);
  });
});

describe('clipTrack', () => {
  it("ne laisse aucun point visible à moins de R du départ, dans toutes les directions", () => {
    for (const maskMeters of [100, 200, 500, 1000] as const) {
      for (let player = 0; player < 30; player++) {
        const settings = privacy(maskMeters);
        for (let direction = 0; direction < 16; direction++) {
          const track = outAndBack(HOME, (direction * Math.PI) / 8, 3 * maskMeters);
          const discs = maskDiscs([track[0], track[track.length - 1]], settings);
          const closest = Math.min(...clipTrack([track], discs).flat().map((point) => meters(point, HOME)));
          expect(closest).toBeGreaterThanOrEqual(maskMeters - 0.5);
        }
      }
    }
  });

  it('laisse retrouver le cercle par trois sorties, jamais les abords du départ', () => {
    // L'attaque : les bouts visibles de trois allers-retours partis du même endroit sont sur
    // le bord du disque, et le cercle qui passe par eux en donne le centre.
    for (const maskMeters of [100, 200, 500, 1000] as const) {
      for (let i = 0; i < 20; i++) {
        const settings = privacy(maskMeters);
        const exits = [0.3, 2.4, 4.4].map((angle) => {
          const track = outAndBack(HOME, angle, 3 * maskMeters + 500);
          return clipTrack([track], maskDiscs([track[0], track[track.length - 1]], settings))[0][0];
        });
        const center = circumcenter(exits);

        expect(meters(center, exits[0])).toBeCloseTo(MASK_RADIUS_RATIO * maskMeters, -1);
        // Garantie, pas paramètre : le centre retrouvé reste à R/2 au moins du départ.
        expect(meters(center, HOME)).toBeGreaterThanOrEqual(maskMeters / 2 - 1);
      }
    }
  });

  it('coupe le tracé exactement au bord du disque', () => {
    const track = straightLine(HOME, 0.3, 2000);
    const [startDisc] = maskDiscs([track[0], track[track.length - 1]], privacy(200));
    const [piece] = clipTrack([track], [startDisc]);

    expect(meters(piece[0], startDisc.center)).toBeCloseTo(startDisc.radiusMeters, 0);
    expect(piece[piece.length - 1]).toEqual(track[track.length - 1]);
  });

  it('retire aussi un passage près du départ au milieu de la sortie', () => {
    // Deux allers-retours : la sortie repasse au départ à mi-parcours.
    const lap = outAndBack(HOME, 1, 1500);
    const track = [...lap, ...lap.slice(1)];
    const discs = maskDiscs([track[0], track[track.length - 1]], privacy(200));
    const pieces = clipTrack([track], discs);

    expect(pieces.length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...pieces.flat().map((point) => meters(point, HOME)))).toBeGreaterThanOrEqual(199.5);
  });

  it("coupe un long segment qui traverse un disque sans s'y arrêter", () => {
    const disc = { center: HOME, radiusMeters: 300 };
    const segment = [moved(HOME, -1000, 50), moved(HOME, 1000, 50)];
    const pieces = clipTrack([segment], [disc]);

    expect(pieces).toHaveLength(2);
    for (const point of pieces.flat()) {
      expect(meters(point, HOME)).toBeGreaterThanOrEqual(299.5);
    }
  });

  it("retire un morceau visible trop court entre deux disques", () => {
    // Cachée jusqu'à 300 m, visible 50 m, cachée de 350 à 450 m, puis visible jusqu'à 1,5 km.
    const line = straightLine(HOME, 0, 1500, 50);
    const pieces = clipTrack([line], [
      { center: HOME, radiusMeters: 300 },
      { center: moved(HOME, 400, 0), radiusMeters: 50 },
    ]);

    expect(pieces).toHaveLength(1);
    expect(meters(pieces[0][0], HOME)).toBeCloseTo(450, 0);
    expect(MIN_PIECE_METERS).toBeGreaterThan(50);
  });

  it('rend le tracé entier sans disque, et rien pour un tracé tout entier masqué', () => {
    const track = straightLine(HOME, 0, 1000);
    expect(clipTrack([track], [])).toEqual([track]);
    expect(clipTrack([track], [{ center: HOME, radiusMeters: 5000 }])).toEqual([]);
  });
});

describe('maskSeries', () => {
  const timed = (coordinates: CoordinatePair[]): ActivitySeries =>
    seriesFromCoordinates(coordinates).map((portion) =>
      portion.map(([, distance, , , longitude, latitude], index) => [
        index * 4,
        distance,
        35 + index,
        2.5,
        longitude,
        latitude,
      ]),
    );

  it('fait repartir le temps et la distance de zéro au premier point visible', () => {
    const track = straightLine(HOME, 0.7, 2000);
    const series = timed(track);
    const discs = maskDiscs([track[0], track[track.length - 1]], privacy(200));
    const masked = maskSeries(series, discs);

    expect(masked).toHaveLength(1);
    const [first] = masked[0];
    expect(first[0]).toBe(0);
    expect(first[1]).toBe(0);
    for (const point of masked.flat()) {
      expect(meters([point[4]!, point[5]!], HOME)).toBeGreaterThanOrEqual(199.5);
    }

    // La longueur cachée au départ ne se déduit pas de la série envoyée.
    const originalFirst = series[0].find((point) => point[4] === first[4] && point[5] === first[5])!;
    expect(originalFirst[1]).toBeGreaterThan(200);
    expect(seriesVisibleMeters(masked)).toBeLessThan(2000 - 200);
  });

  it("compte une partie cachée au milieu comme une pause : ni temps ni distance ajoutés", () => {
    const lap = outAndBack(HOME, 2, 1200);
    const track = [...lap, ...lap.slice(1)];
    const discs = maskDiscs([track[0], track[track.length - 1]], privacy(200));
    const masked = maskSeries(timed(track), discs);

    expect(masked.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < masked.length; i++) {
      const previousEnd = masked[i - 1][masked[i - 1].length - 1];
      expect(masked[i][0][0]).toBe(previousEnd[0]);
      expect(masked[i][0][1]).toBe(previousEnd[1]);
    }
  });

  it('coupe la portion quand le segment entre deux points visibles traverse un disque', () => {
    const series: ActivitySeries = [[
      [0, 0, null, null, ...moved(HOME, -1000, 50)],
      [10, 2000, null, null, ...moved(HOME, 1000, 50)],
      [20, 2100, null, null, ...moved(HOME, 1100, 50)],
    ]];
    const masked = maskSeries(series, [{ center: HOME, radiusMeters: 300 }]);

    // Le premier point reste seul : sa portion est écartée, la suite repart de zéro.
    expect(masked).toEqual([[
      [0, 0, null, null, ...moved(HOME, 1000, 50)],
      [10, 100, null, null, ...moved(HOME, 1100, 50)],
    ]]);
  });

  it("retire un morceau visible trop court, sans compter son temps ni sa distance", () => {
    // Ligne vers l'est, un point tous les 10 m : cachée jusqu'à 300 m, visible 50 m, cachée
    // de 350 à 450 m, puis visible jusqu'à 1,5 km.
    const track = straightLine(HOME, 0, 1500);
    const discs = [
      { center: HOME, radiusMeters: 300 },
      { center: moved(HOME, 400, 0), radiusMeters: 50 },
    ];
    const masked = maskSeries(timed(track), discs);

    expect(masked).toHaveLength(1);
    expect(masked[0][0].slice(0, 2)).toEqual([0, 0]);
    expect(meters([masked[0][0][4]!, masked[0][0][5]!], HOME)).toBeGreaterThan(449);
    expect(seriesVisibleMeters(masked)).toBeGreaterThanOrEqual(1000);
    expect(seriesVisibleMeters(masked)).toBeLessThan(1500 - 450);
  });

  it('garde le temps nul d\'un tracé sans horodatage', () => {
    const track = straightLine(HOME, 0, 1500);
    const discs = maskDiscs([track[0], track[track.length - 1]], privacy(100));
    const masked = maskSeries(seriesFromCoordinates(track), discs);

    expect(masked.flat().every((point) => point[0] === null)).toBe(true);
    expect(seriesPositions(masked)).toHaveLength(1);
  });
});

describe('followerThumbnail', () => {
  const track = outAndBack(HOME, 0.4, 3000);

  it("n'envoie rien quand la carte est cachée", () => {
    expect(followerThumbnail(track, undefined)).toBeNull();
    expect(followerThumbnail(track, { ...privacy(200), visibility: 'owner' })).toBeNull();
  });

  it("n'envoie rien quand la partie visible est trop courte", () => {
    // Au plus 2 × 40 m visibles : le disque commence à 200 m du départ au plus près.
    const short = outAndBack(HOME, 0.4, 200 + MIN_VISIBLE_METERS / 5);
    expect(followerThumbnail(short, privacy(200))).toBeNull();
  });

  it('envoie un tracé allégé, masqué et arrondi', () => {
    // Zigzag de 3 km, un point tous les 5 m : bien plus de points saillants que la vignette n'en garde.
    const dense = Array.from({ length: 601 }, (_, i) => moved(HOME, i * 5, 30 * Math.sin(i / 3)));
    const pieces = followerThumbnail(dense, privacy(200))!;

    expect(pieces.flat().length).toBeLessThanOrEqual(THUMBNAIL_MAX_POINTS + 4);
    for (const point of pieces.flat()) {
      expect(meters(point, HOME)).toBeGreaterThanOrEqual(199.5);
      expect(Math.abs(point[0] * 1e6 - Math.round(point[0] * 1e6))).toBeLessThan(1e-6);
    }
  });

  it('envoie tout le tracé avec un rayon de 0', () => {
    const pieces = followerThumbnail(straightLine(HOME, 0, 1000), privacy(0))!;
    expect(pieces).toHaveLength(1);
    expect(pieces[0][0]).toEqual(HOME);
  });
});

describe('libraryRouteTrace', () => {
  // Assez long pour que deux disques de 2 km, décalés de 1 km au plus, en laissent voir.
  const track = straightLine(HOME, 0.4, 8000, 20);
  const end = track[track.length - 1];

  /** Chaque morceau commence et finit sur le bord d'un des disques. */
  function expectCutOn(pieces: CoordinatePair[][], discs: ReturnType<typeof maskDiscs>) {
    for (const piece of pieces) {
      for (const point of [piece[0], piece[piece.length - 1]]) {
        const gaps = discs.map((disc) => Math.abs(meters(point, disc.center) - disc.radiusMeters));
        expect(Math.min(...gaps)).toBeLessThan(1);
      }
    }
  }

  it.each([200, 500, 1000] as const)('reprend les disques de la carte de l\'auteur avec %d m', (maskMeters) => {
    const author = privacy(maskMeters);
    const pieces = libraryRouteTrace(track, author);

    expect(pieces.length).toBeGreaterThan(0);
    expectCutOn(pieces, maskDiscs([HOME, end], author));
    for (const point of pieces.flat()) {
      expect(meters(point, HOME)).toBeGreaterThanOrEqual(maskMeters - 0.5);
      expect(meters(point, end)).toBeGreaterThanOrEqual(maskMeters - 0.5);
    }
  });

  it.each([0, 100] as const)('masque 200 m au moins avec un rayon de %d m', (maskMeters) => {
    const author = privacy(maskMeters);
    const pieces = libraryRouteTrace(track, author);

    expectCutOn(pieces, maskDiscs([HOME, end], { ...author, maskMeters: LIBRARY_MIN_MASK_METERS }));
    for (const point of pieces.flat()) {
      expect(meters(point, HOME)).toBeGreaterThanOrEqual(LIBRARY_MIN_MASK_METERS - 0.5);
      expect(meters(point, end)).toBeGreaterThanOrEqual(LIBRARY_MIN_MASK_METERS - 0.5);
    }
  });

  it('ne rend rien quand moins de 200 m restent visibles', () => {
    expect(libraryRouteTrace(outAndBack(HOME, 0.4, 200 + MIN_VISIBLE_METERS / 5), privacy(0))).toEqual([]);
    expect(libraryRouteTrace(track, privacy(1000)).length).toBeGreaterThan(0);
    expect(libraryRouteTrace(track.slice(0, 1), privacy(200))).toEqual([]);
  });
});
