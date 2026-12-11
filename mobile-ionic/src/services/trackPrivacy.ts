import type { TracePoint } from "./traceProjection";

/**
 * Carte des sorties (#120) : visible du joueur seul, ou aussi de ses abonnés (ses amis
 * réciproques pour un compte privé), départ et arrivée masqués dans un rayon. Mêmes
 * valeurs que `TRACK_VISIBILITIES` et `TRACK_MASK_METERS` de l'API
 * (`apps/api/src/core/entities/player.ts`), ce que vérifie `trackPrivacy.test.ts`. Un
 * parcours publié masqué prend le rayon de la carte, 200 m au moins (#213).
 */
export type TrackVisibility = "owner" | "followers";

export const TRACK_MASK_METERS = [0, 50, 100, 200, 500, 1000] as const;
export type TrackMaskMeters = (typeof TRACK_MASK_METERS)[number];
export const DEFAULT_TRACK_MASK_METERS: TrackMaskMeters = 200;

/**
 * Distance masquée minimale d'un parcours de la bibliothèque : `LIBRARY_MIN_MASK_METERS` de
 * l'API (`core/services/trackPrivacy.ts`).
 */
export const LIBRARY_MIN_MASK_METERS: TrackMaskMeters = 200;

/**
 * Distance masquée d'un parcours publié avec cette carte, hors « Aucun » : celle de la
 * carte, 200 m au moins, comme les parcours que les sorties ajoutent à la bibliothèque
 * (#213). Deux distances différentes tireraient deux zones cachées, que l'on pourrait
 * croiser pour situer le départ.
 */
export function publicationMaskMeters(
  mapMaskMeters: TrackMaskMeters,
): TrackMaskMeters {
  return mapMaskMeters > LIBRARY_MIN_MASK_METERS
    ? mapMaskMeters
    : LIBRARY_MIN_MASK_METERS;
}

/**
 * Longueur visible sous laquelle les abonnés ne reçoivent aucune position, même avec la
 * carte montrée : `MIN_VISIBLE_METERS` de l'API (`core/services/trackPrivacy.ts`).
 */
export const MIN_FOLLOWER_TRACE_METERS = 200;

/**
 * Signalé après chaque réglage enregistré par le serveur : le détail d'une sortie, resté
 * monté dans la pile d'Ionic pendant le passage par les paramètres, relit ce qu'en voient
 * les abonnés.
 */
export const TRACK_PRIVACY_CHANGED_EVENT = "stride:carte-modifiee";

export function announceTrackPrivacyChanged(): void {
  window.dispatchEvent(new Event(TRACK_PRIVACY_CHANGED_EVENT));
}

export interface TrackPrivacySettings {
  visibility: TrackVisibility;
  maskMeters: TrackMaskMeters;
}

export function isTrackMaskMeters(value: unknown): value is TrackMaskMeters {
  return TRACK_MASK_METERS.some((meters) => meters === value);
}

/** Réglage lu dans le profil ; carte cachée et 200 m tant que l'API ne l'a pas renvoyé. */
export function trackPrivacyOf(
  player:
    | { trackVisibility?: TrackVisibility; trackMaskMeters?: number }
    | null
    | undefined,
): TrackPrivacySettings {
  return {
    visibility: player?.trackVisibility === "followers" ? "followers" : "owner",
    maskMeters: isTrackMaskMeters(player?.trackMaskMeters)
      ? player.trackMaskMeters
      : DEFAULT_TRACK_MASK_METERS,
  };
}

/**
 * Position lisible : longitude et latitude finies, dans leurs bornes. Recopiée ici et non
 * importée de `api/validation`, qui charge les clients de l'API : `players.ts` importe
 * ce fichier, et l'import inverse ferait un cycle.
 */
function toTracePoint(value: unknown): TracePoint | null {
  if (!Array.isArray(value)) return null;

  const [longitude, latitude]: unknown[] = value;
  if (
    typeof longitude !== "number" ||
    typeof latitude !== "number" ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    Math.abs(longitude) > 180 ||
    Math.abs(latitude) > 90
  )
    return null;
  return [longitude, latitude];
}

/**
 * Morceaux de tracé envoyés par l'API (vignette du fil, aperçu du propriétaire) : des
 * listes de positions valides. Un morceau de moins de deux points est écarté ; `null`
 * si la valeur n'est pas une liste de listes de positions.
 */
export function toTracePieces(value: unknown): TracePoint[][] | null {
  if (!Array.isArray(value)) return null;

  const pieces: TracePoint[][] = [];
  for (const piece of value) {
    if (!Array.isArray(piece)) return null;
    const points: TracePoint[] = [];
    for (const entry of piece) {
      const point = toTracePoint(entry);
      if (!point) return null;
      points.push(point);
    }
    if (points.length >= 2) pieces.push(points);
  }
  return pieces;
}
