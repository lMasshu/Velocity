import type { TrophyRarity } from "./apiClient";

/**
 * Dessin des cadres d'avatar (#168), validé sur la planche : plus le cadre est rare, plus il
 * est anguleux (cercle, polygones, étoiles, cristal). Tous sont dorés : la rareté ne sert
 * qu'à la vitrine. Les identifiants et raretés suivent le catalogue de l'API (`apps/api/src/core/services/rewards.ts`) ; un identifiant inconnu
 * (API plus récente) n'affiche aucun cadre.
 *
 * Repère des dessins : photo de rayon 34 centrée en (50, 50). Tous les cadres sont ramenés au
 * même demi-côté (`COMMON_EXTENT`), puis `PlayerAvatar` fait tenir ce carré à la place de
 * l'anneau vert : la photo garde sa taille et le cadre en recouvre le bord.
 */
export interface FrameElement {
  tag: "circle" | "polygon" | "path";
  attrs: Record<string, string | number>;
}

export interface AvatarFrame {
  rarity: TrophyRarity;
  /** Demi-côté du dessin, depuis le centre : sert au `viewBox`. */
  extent: number;
  elements: FrameElement[];
}

const FACE_RADIUS = 34;
/**
 * Demi-côté commun à tous les cadres : un cadre rare n'est pas plus encombrant qu'un cadre
 * commun, et l'épaisseur visible sur la photo reste la même. Chaque dessin y est ramené par
 * `toCommonSize`.
 */
const COMMON_EXTENT = 54;
/** Épaisseur des traits : un compromis entre les avatars de liste et ceux du profil. */
const STROKE = 1.25;
const QUARTER = Math.PI / 2;

function point(radius: number, angle: number): string {
  const x = 50 + radius * Math.sin(angle);
  const y = 50 - radius * Math.cos(angle);
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}

function regularPolygon(sides: number, inradius: number, rotation = 0): string {
  const circumradius = inradius / Math.cos(Math.PI / sides);
  return Array.from({ length: sides }, (_, i) =>
    point(circumradius, rotation + (2 * Math.PI * i) / sides),
  ).join(" ");
}

function star(branches: number, outer: number, inner: number, rotation = 0) {
  return Array.from({ length: 2 * branches }, (_, i) =>
    point(i % 2 ? inner : outer, rotation + (Math.PI * i) / branches),
  ).join(" ");
}

function ring(radius: number, width: number): FrameElement {
  return {
    tag: "circle",
    attrs: { cx: 50, cy: 50, r: radius, strokeWidth: width * STROKE },
  };
}

/** Contour seul : un aplat, même léger, recouvrirait la photo d'un voile doré. */
function outline(points: string, width: number): FrameElement {
  return {
    tag: "polygon",
    attrs: { points, strokeWidth: width * STROKE },
  };
}

function spikes(angles: number[], from: number, to: number, half: number) {
  return angles.map<FrameElement>((angle) => ({
    tag: "polygon",
    attrs: {
      points: `${point(from, angle - half)} ${point(to, angle)} ${point(from, angle + half)}`,
      fill: "currentColor",
      stroke: "none",
    },
  }));
}

function facets(count: number, outer: number, inner: number) {
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return {
      tag: "path",
      attrs: {
        d: `M${point(outer, angle)}L${point(inner, angle)}`,
        strokeWidth: 1.5 * STROKE,
      },
    } satisfies FrameElement;
  });
}

const CARDINALS = [0, QUARTER, 2 * QUARTER, 3 * QUARTER];

/** Dessins de la planche, chacun à sa taille d'origine (`extent`). */
const FRAME_DESIGNS: Readonly<Record<string, AvatarFrame>> = {
  "frame-level-5": {
    rarity: "common",
    extent: 42,
    elements: [ring(38, 4)],
  },
  "frame-level-10": {
    rarity: "common",
    extent: 53,
    elements: [ring(38, 4), ...spikes(CARDINALS, 39, 52, 0.16)],
  },
  "frame-level-20": {
    rarity: "uncommon",
    extent: 44,
    elements: [outline(regularPolygon(12, 38, Math.PI / 12), 4)],
  },
  "frame-level-30": {
    rarity: "uncommon",
    extent: 55,
    elements: [
      outline(regularPolygon(8, 38, Math.PI / 8), 4),
      ...spikes(CARDINALS, 40, 54, 0.15),
    ],
  },
  "frame-level-50": {
    rarity: "rare",
    extent: 49,
    elements: [outline(regularPolygon(6, 38), 4.5)],
  },
  "frame-objectives-1": {
    rarity: "rare",
    extent: 57,
    elements: [
      outline(regularPolygon(6, 37), 3.5),
      outline(regularPolygon(6, 46), 2.5),
    ],
  },
  "frame-level-75": {
    rarity: "epic",
    extent: 61,
    elements: [
      outline(star(6, 55, 41), 3.5),
      outline(regularPolygon(6, 36, Math.PI / 6), 2),
    ],
  },
  "frame-objectives-5": {
    rarity: "epic",
    extent: 62,
    elements: [
      outline(star(8, 56, 42, Math.PI / 8), 3.5),
      outline(regularPolygon(8, 37, Math.PI / 8), 2),
    ],
  },
  "frame-level-100": {
    rarity: "legendary",
    extent: 66,
    elements: [
      outline(star(12, 58, 44), 3),
      outline(regularPolygon(6, 37), 3),
      ...spikes([0], 56, 66, 0.07),
    ],
  },
  "frame-objectives-15": {
    rarity: "legendary",
    extent: 65,
    elements: [
      outline(star(6, 60, 40), 3),
      outline(star(6, 50, 41, Math.PI / 6), 2),
      ...facets(6, 60, 42),
      outline(regularPolygon(6, 37), 3),
    ],
  },
};

/**
 * Ramène un dessin au demi-côté commun : chaque rayon est étiré ou comprimé depuis le bord de
 * la photo (rayon 34), qui ne change pas. Les épaisseurs de trait restent celles du dessin.
 */
function toCommonSize(design: AvatarFrame): AvatarFrame {
  const ratio = (COMMON_EXTENT - FACE_RADIUS) / (design.extent - FACE_RADIUS);
  const radius = (r: number) => FACE_RADIUS + (r - FACE_RADIUS) * ratio;
  const move = (x: number, y: number) => {
    const distance = Math.hypot(x - 50, y - 50);
    const scale = distance === 0 ? 1 : radius(distance) / distance;
    return `${(50 + (x - 50) * scale).toFixed(2)},${(50 + (y - 50) * scale).toFixed(2)}`;
  };
  const movePoints = (points: string) =>
    points.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, x: string, y: string) =>
      move(Number(x), Number(y)),
    );

  return {
    rarity: design.rarity,
    extent: COMMON_EXTENT,
    elements: design.elements.map(({ tag, attrs }) => {
      if (tag === "circle") {
        return { tag, attrs: { ...attrs, r: radius(Number(attrs.r)) } };
      }
      const key = tag === "polygon" ? "points" : "d";
      return {
        tag,
        attrs: { ...attrs, [key]: movePoints(String(attrs[key])) },
      };
    }),
  };
}

export const AVATAR_FRAMES: Readonly<Record<string, AvatarFrame>> =
  Object.fromEntries(
    Object.entries(FRAME_DESIGNS).map(([id, design]) => [
      id,
      toCommonSize(design),
    ]),
  );

export function avatarFrame(id: string | null | undefined): AvatarFrame | null {
  // Propriété propre seulement : « constructor » ou « toString » renverraient une fonction.
  // Pas d'Object.hasOwn (ES2022), absent des vieilles WebView du build legacy.
  if (!id || !Object.prototype.hasOwnProperty.call(AVATAR_FRAMES, id)) {
    return null;
  }
  return AVATAR_FRAMES[id];
}
