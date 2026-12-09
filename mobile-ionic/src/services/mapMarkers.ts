/**
 * Marqueurs de position de la carte d'enregistrement (#168). Le marqueur par défaut est
 * pour tous ; les autres se débloquent en contribuant à des défis collectifs atteints dans
 * plusieurs régions (récompenses `marker-regions-<n>` de l'API). Le choix reste sur
 * l'appareil, comme la palette.
 *
 * Chaque marqueur a deux dessins : la pastille, sans cap fiable, et la flèche orientée par
 * le cap du téléphone (Map.tsx). Ils sont cernés d'un contraste fort pour rester visibles
 * sur la carte claire, la carte sombre et le satellite.
 */
export type MapMarkerId = "default" | "balise" | "comete" | "boussole";

export interface MapMarker {
  id: MapMarkerId;
  /** Récompense qui le débloque, `null` pour le marqueur par défaut. */
  rewardId: string | null;
  /** Contenu SVG de la pastille, dans une boîte de 16 × 16. */
  dot: string;
  /** Contenu SVG de la flèche, pointe vers le haut, dans une boîte de 24 × 24. */
  arrow: string;
}

export const DEFAULT_MAP_MARKER: MapMarkerId = "default";

const ARROW = "M12 2 20 21 12 16.5 4 21Z";

const DEFAULT_MARKER: MapMarker = {
  id: DEFAULT_MAP_MARKER,
  rewardId: null,
  dot: '<circle cx="8" cy="8" r="6.5" fill="#ffffff" stroke="#020617" stroke-width="3"/>',
  arrow: `<path d="${ARROW}" fill="#ffffff" stroke="#020617" stroke-width="2" stroke-linejoin="round"/>`,
};

export const MAP_MARKERS: readonly MapMarker[] = [
  DEFAULT_MARKER,
  {
    id: "balise",
    rewardId: "marker-regions-2",
    dot:
      '<circle cx="8" cy="8" r="6.5" fill="#ffffff" stroke="#1d4ed8" stroke-width="3"/>' +
      '<circle cx="8" cy="8" r="2.2" fill="#1d4ed8"/>',
    arrow: `<path d="${ARROW}" fill="#1d4ed8" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    id: "comete",
    rewardId: "marker-regions-5",
    dot:
      '<circle cx="8" cy="8" r="6.5" fill="#020617" stroke="#ffffff" stroke-width="3"/>' +
      '<circle cx="8" cy="8" r="2" fill="#ffffff"/>',
    // La traîne déborde sous la flèche : la boîte SVG la laisse dépasser (overflow visible).
    arrow:
      '<path d="M8.5 21 7 27M12 19v9M15.5 21l1.5 6" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.85"/>' +
      `<path d="${ARROW}" fill="#020617" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>`,
  },
  {
    id: "boussole",
    rewardId: "marker-regions-13",
    dot:
      '<circle cx="8" cy="8" r="6.5" fill="#f59e0b" stroke="#020617" stroke-width="3"/>' +
      '<path d="M8 4.5 10 8 8 11.5 6 8Z" fill="#ffffff"/>',
    arrow:
      `<path d="${ARROW}" fill="#f59e0b" stroke="#020617" stroke-width="2" stroke-linejoin="round"/>` +
      '<path d="M12 6.5v8" stroke="#ffffff" stroke-width="1.6" stroke-linecap="round"/>',
  },
];

export function findMapMarker(id: string): MapMarker | undefined {
  return MAP_MARKERS.find((marker) => marker.id === id);
}

/** Marqueur d'un choix enregistré, celui par défaut pour un choix inconnu. */
export function mapMarkerOrDefault(id: string): MapMarker {
  return findMapMarker(id) ?? DEFAULT_MARKER;
}

/**
 * Récompense d'un marqueur que cette version sait dessiner. Un marqueur ajouté plus tard à
 * l'API est ignoré : proposé, il s'afficherait et s'appliquerait comme celui par défaut.
 */
export function isKnownMarkerReward(rewardId: string): boolean {
  return MAP_MARKERS.some((marker) => marker.rewardId === rewardId);
}

/** Marqueur d'une récompense, celui par défaut sans récompense ou pour une récompense inconnue. */
export function markerForReward(rewardId: string | null): MapMarker {
  return (
    MAP_MARKERS.find((marker) => marker.rewardId === rewardId) ?? DEFAULT_MARKER
  );
}

/** Contenu de l'élément du marqueur Mapbox : halo, pastille et flèche (affichée avec un cap). */
export function mapMarkerHtml(marker: MapMarker): string {
  return (
    '<div class="workout-marker-pulse"></div>' +
    `<svg class="workout-marker-dot" viewBox="0 0 16 16" aria-hidden="true">${marker.dot}</svg>` +
    `<svg class="workout-marker-arrow" viewBox="0 0 24 24" aria-hidden="true">${marker.arrow}</svg>`
  );
}

/**
 * Image d'un dessin du marqueur, pour un aperçu hors de la carte. La boîte de la flèche est
 * agrandie vers le bas pour garder la traîne de la Comète, qu'une image ne laisse pas dépasser.
 */
export function mapMarkerImage(
  marker: MapMarker,
  part: "dot" | "arrow",
): string {
  const svg =
    part === "dot"
      ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${marker.dot}</svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 30">${marker.arrow}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
