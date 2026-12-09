import type mapboxgl from "mapbox-gl";
import type { SportType } from "./activityStats";
import {
  fetchMultiPointRoute,
  RouteResult,
  TransportProfile,
} from "./mapboxDirections";
import {
  isCommercialMapboxPlace,
  isDiscoveryMapboxPlace,
  searchNearbyPointsOfInterest,
} from "./mapboxGeocoding";
import { haversineMeters } from "./geo";
import { formatMetricNumber } from "./formatMetricNumber";

type RoutedQuestType = "loop" | "poi" | "linear";
export type QuestType = RoutedQuestType | "distance";
export type QuestDifficulty = "easy" | "medium" | "hard" | "epic";

export interface GeneratedQuest {
  id: string;
  title: string;
  description: string;
  type: QuestType;
  difficulty: QuestDifficulty;
  xpReward: number;
  origin: [number, number]; // [lng, lat]
  destination: [number, number]; // [lng, lat]
  waypoints: [number, number][]; // Liste ordonnée de points à parcourir
  targetPoiName?: string;
  targetDistanceMeters?: number;
  attempt?: {
    startedAt: number;
    expiresAt: number;
    day?: string;
    sport?: SportType;
  };
  route: RouteResult;
  returnRoute?: RouteResult;
  createdAt: number;
}

export type QuestGenerationPhase = "finding-target" | "routing" | "refining";
export interface QuestGeneratorOptions {
  onProgress?: (phase: QuestGenerationPhase) => void;
  userLocation: [number, number]; // [lng, lat]
  preferredType?: QuestType | "any";
  poiTarget?: Awaited<ReturnType<typeof findNearbyPoiTarget>>;
  targetDistanceKm?: number; // Distance cible (ex: 1.5, 3, 5, 10)
  dailyReward?: { difficulty: QuestDifficulty; rewardXp: number };
  profile?: TransportProfile;
  mapboxToken?: string;
  mapInstance?: mapboxgl.Map | null;
}

// Consignes sportives des défis générés, sans récit : le titre décrit le parcours.
const LORE_TEMPLATES: Record<RoutedQuestType, { actions: string[] }> = {
  loop: {
    actions: [
      "Passez par chaque étape et revenez à votre point de départ.",
      "Bouclez le circuit à votre rythme, sans faire demi-tour.",
      "Suivez la boucle jusqu'au bout pour revenir au départ.",
    ],
  },
  poi: {
    actions: [
      "Rejoignez ce lieu d'intérêt en suivant le tracé proposé.",
      "Rendez-vous à ce point de repère à votre rythme.",
    ],
  },
  linear: {
    actions: [
      "Allez d'un point à l'autre en suivant le tracé proposé.",
      "Suivez l'itinéraire jusqu'à l'arrivée à votre rythme.",
    ],
  },
};

/**
 * Calcule la difficulté RPG en fonction de la distance
 */
export function getDifficultyFromDistance(distanceKm: number): QuestDifficulty {
  if (distanceKm <= 2.5) return "easy";
  if (distanceKm <= 5.5) return "medium";
  if (distanceKm <= 9.5) return "hard";
  return "epic";
}

/**
 * Calcule l'XP récompensé pour une quête
 */
export function computeQuestXp(
  distanceKm: number,
  elevationGain: number,
  type: QuestType,
): number {
  const baseRate = 120; // 120 XP par kilomètre
  const elevRate = 1.5; // 1.5 XP par mètre de D+
  const typeBonus = type === "loop" ? 50 : type === "poi" ? 40 : 20;

  const total = Math.round(
    distanceKm * baseRate + elevationGain * elevRate + typeBonus,
  );
  return Math.max(80, total);
}

/**
 * Projette des coordonnées géographiques à partir d'un point, d'une distance (km) et d'un azimut (degrés)
 */
function projectPoint(
  origin: [number, number],
  distanceKm: number,
  bearingDeg: number,
): [number, number] {
  const [lng, lat] = origin;
  const rad = (bearingDeg * Math.PI) / 180;

  const deltaLat = (distanceKm / 111.32) * Math.cos(rad);
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const deltaLng = (distanceKm / (111.32 * (cosLat || 1))) * Math.sin(rad);

  return [
    Number((lng + deltaLng).toFixed(6)),
    Number((lat + deltaLat).toFixed(6)),
  ];
}

/**
 * Calcule l'angle (bearing) initial entre deux points en degrés [0, 360[
 */
export function calculateBearing(
  from: [number, number],
  to: [number, number],
): number {
  const [lng1, lat1] = from;
  const [lng2, lat2] = to;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const lat1Rad = (lat1 * Math.PI) / 180;
  const lat2Rad = (lat2 * Math.PI) / 180;

  const y = Math.sin(dLng) * Math.cos(lat2Rad);
  const x =
    Math.cos(lat1Rad) * Math.sin(lat2Rad) -
    Math.sin(lat1Rad) * Math.cos(lat2Rad) * Math.cos(dLng);

  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

export interface OverlapAnalysis {
  overlapRatio: number; // Ratio [0, 1] de segments retour proches de l'aller en sens inverse
  overlappingMeters: number; // Distance estimée en mètres parcourue en aller-retour
  hasSignificantOverlap: boolean; // Vrai si overlapRatio >= 0.18
}

/**
 * Détecte les allers-retours (superpositions de chemin) en comparant la branche aller
 * (première moitié du tracé) et la branche retour (seconde moitié).
 */
export function detectRouteOverlap(
  coordinates: [number, number][],
  proximityThresholdMeters = 24,
): OverlapAnalysis {
  if (!coordinates || coordinates.length < 10) {
    return {
      overlapRatio: 0,
      overlappingMeters: 0,
      hasSignificantOverlap: false,
    };
  }

  const mid = Math.floor(coordinates.length / 2);
  const outward = coordinates.slice(0, mid);
  const returnBranch = coordinates.slice(mid);

  let overlappingCount = 0;
  let overlappingMeters = 0;

  // Échantillonnage fluide pour une analyse quasi-instantanée (< 2ms)
  const sampleStep = Math.max(1, Math.floor(returnBranch.length / 60));
  // Marge tampon pour ne pas compter le départ et l'arrivée comme superposition
  const bufferMargin = Math.min(6, Math.floor(outward.length * 0.1));

  for (let i = 0; i < returnBranch.length - 1; i += sampleStep) {
    const ptReturn = returnBranch[i];
    let isNearOutward = false;

    for (let j = bufferMargin; j < outward.length - bufferMargin; j++) {
      const d = haversineMeters(ptReturn, outward[j]);
      if (d <= proximityThresholdMeters) {
        isNearOutward = true;
        break;
      }
    }

    if (isNearOutward) {
      overlappingCount++;
      const nextIdx = Math.min(returnBranch.length - 1, i + sampleStep);
      overlappingMeters += haversineMeters(ptReturn, returnBranch[nextIdx]);
    }
  }

  const sampledTotal = Math.ceil((returnBranch.length - 1) / sampleStep);
  const overlapRatio =
    sampledTotal > 0 ? Number((overlappingCount / sampledTotal).toFixed(2)) : 0;

  return {
    overlapRatio,
    overlappingMeters: Math.round(overlappingMeters),
    hasSignificantOverlap: overlapRatio >= 0.18,
  };
}

/**
 * Décale et écarte latéralement les sommets de la boucle vers l'extérieur pour éliminer
 * les superpositions de chemins et forcer le routeur à emprunter des rues ou sentiers parallèles.
 */
export function widenWaypointsOnOverlap(
  waypoints: [number, number][],
  center: [number, number],
  widenFactor = 1.35,
): [number, number][] {
  if (!waypoints || waypoints.length < 4) return waypoints;

  const result: [number, number][] = [center];

  // Calcul de l'axe général du tracé depuis le premier et dernier point intermédiaire
  const midIndex = Math.floor(waypoints.length / 2);
  const apex = waypoints[midIndex];
  const axis = calculateBearing(center, apex);

  for (let i = 1; i < waypoints.length - 1; i++) {
    const pt = waypoints[i];
    const distKm = haversineMeters(center, pt) / 1000;
    const brng = calculateBearing(center, pt);

    // Écartement angulaire : pousser vers l'extérieur de l'axe
    const angleDiff = ((brng - axis + 540) % 360) - 180;
    const sign = angleDiff >= 0 ? 1 : -1;
    const widenedAngle =
      (axis + sign * (Math.abs(angleDiff) * 1.25 + 15) + 360) % 360;
    const widenedDist = distKm * widenFactor;

    result.push(projectPoint(center, widenedDist, widenedAngle));
  }

  result.push(center);
  return result;
}

/**
 * Génère des étapes pour une boucle fermée asymétrique basée sur le principe géométrique
 * du "Circle Center Offset" : le joueur part du bord d'un cercle virtuel déporté,
 * ce qui garantit un angle de divergence net au départ et élimine les allers-retours.
 */
export function generateLoopWaypoints(
  center: [number, number],
  targetDistanceKm = 3,
  scaleFactor = 1.0,
  axisAngle?: number,
  isClockwise?: boolean,
  lateralSpread = 1.0,
): [number, number][] {
  const effectiveDistance = targetDistanceKm * scaleFactor;

  // Rayon d'exploration calibré d'après la sinuosité réelle des rues (~1.25 à 1.30)
  // Périmètre = 2 * PI * R * sinuosité
  const baseRadius = Math.max(
    0.22,
    Math.min(
      effectiveDistance * 0.26,
      effectiveDistance / (2 * Math.PI * 1.25),
    ),
  );
  const explorationRadius = baseRadius * lateralSpread;

  // Axe d'exploration général
  const mainAxis = axisAngle ?? Math.random() * 360;
  const clockwise = isClockwise ?? Math.random() > 0.5;
  const sign = clockwise ? 1 : -1;

  // Centre virtuel déporté pour garantir une géométrie convexe sans demi-tour
  const virtualCenter = projectPoint(center, explorationRadius, mainAxis);
  const baseAngle = (mainAxis + 180) % 360; // Position initiale du coureur sur le cercle virtuel

  const waypoints: [number, number][] = [center];

  if (targetDistanceKm < 3.8) {
    // 3 sommets intermédiaires (triangle équilibré)
    const angles = [75, 155, 245];
    for (const delta of angles) {
      const a = (baseAngle + sign * delta + 360) % 360;
      waypoints.push(projectPoint(virtualCenter, explorationRadius, a));
    }
  } else if (targetDistanceKm < 7.0) {
    // 4 sommets intermédiaires (quadrilatère équilibré)
    const angles = [65, 135, 210, 285];
    for (const delta of angles) {
      const a = (baseAngle + sign * delta + 360) % 360;
      waypoints.push(projectPoint(virtualCenter, explorationRadius, a));
    }
  } else {
    // 5 sommets intermédiaires (pentagone pour longues distances)
    const angles = [55, 115, 180, 245, 305];
    for (const delta of angles) {
      const a = (baseAngle + sign * delta + 360) % 360;
      waypoints.push(projectPoint(virtualCenter, explorationRadius, a));
    }
  }

  // Fermeture stricte sur le point de départ
  waypoints.push(center);
  return waypoints;
}

/**
 * Génère une boucle "Découverte" intégrant un POI réel en évitant strictement l'aller-retour.
 * Le jalon de retour est projeté orthogonalement (à 90°) depuis le milieu du segment,
 * formant un triangle ou cerf-volant large garantissant des routes aller et retour disjointes.
 */
export function generatePoiLoopWaypoints(
  center: [number, number],
  poiCoords: [number, number],
  targetDistanceKm = 3,
  lateralScale = 1.0,
): [number, number][] {
  const bearingToPoi = calculateBearing(center, poiCoords);
  const distToPoiMeters = haversineMeters(center, poiCoords);
  const distToPoiKm = distToPoiMeters / 1000;

  // Calcul du point médian entre le départ et le POI
  const midpoint: [number, number] = [
    Number(((center[0] + poiCoords[0]) / 2).toFixed(6)),
    Number(((center[1] + poiCoords[1]) / 2).toFixed(6)),
  ];

  // Déterminer le flanc de retour (orthogonal à 90° par rapport à l'axe vers le POI)
  const isClockwise = Math.random() > 0.5;
  const sign = isClockwise ? 1 : -1;
  const orthogonalAngle = (bearingToPoi + sign * 90 + 360) % 360;

  // Distance d'écartement latéral pour forcer la séparation des voies
  const lateralDist = Math.max(
    0.35,
    Math.min(
      distToPoiKm * 0.65 * lateralScale,
      targetDistanceKm * 0.3 * lateralScale,
    ),
  );

  const returnWaypoint = projectPoint(midpoint, lateralDist, orthogonalAngle);

  // Séquence : Centre -> POI -> Flanc de retour latéral disjoint -> Centre
  return [center, poiCoords, returnWaypoint, center];
}

// Typologies riches de points d'intérêt : forêts, puits, sources, panoramas, patrimoine rural...
const POI_EXPLORATION_CATEGORIES = [
  // Nature & Forêts
  {
    query: "forêt",
    prefix: "Exploration de la",
    fallback: "Forêt des Murmures",
    category: "🌲 Forêt",
    action:
      "Pénétrez sous la canopée et explorez les sentiers boisés pour valider cette reconnaissance.",
  },
  {
    query: "bois",
    prefix: "Traversée du",
    fallback: "Bois des Chênes Anciens",
    category: "🌲 Bois",
    action:
      "Franchissez ce massif forestier pour affûter votre sens de l'orientation.",
  },
  {
    query: "clairière",
    prefix: "Halte à la",
    fallback: "Clairière du Repos",
    category: "🌿 Clairière",
    action: "Trouvez cette clairière paisible au cœur de la végétation.",
  },
  {
    query: "arbre",
    prefix: "Découverte de l'",
    fallback: "Arbre Remarquable",
    category: "🌳 Arbre remarquable",
    action:
      "Rejoignez ce végétal imposant qui veille sur les environs depuis des décennies.",
  },
  {
    query: "parc",
    prefix: "Visite du",
    fallback: "Parc Naturel",
    category: "🍃 Espace vert",
    action: "Parcourez les allées de ce havre de verdure.",
  },

  // Eau, Puits & Ouvrages ruraux
  {
    query: "puits",
    prefix: "Reconnaissance du",
    fallback: "Vieux Puits",
    category: "🪣 Puits",
    action:
      "Retrouvez ce puits historique, témoin séculaire des chemins ruraux.",
  },
  {
    query: "source",
    prefix: "À la recherche de la",
    fallback: "Source des Roches",
    category: "💧 Source d'eau",
    action: "Rendez-vous au point de jaillissement de cette source naturelle.",
  },
  {
    query: "fontaine",
    prefix: "Halte à la",
    fallback: "Fontaine des Sentiers",
    category: "⛲ Fontaine",
    action: "Marquez une étape auprès de ce point d'eau remarquable.",
  },
  {
    query: "lavoir",
    prefix: "Passage au",
    fallback: "Lavoir Historique",
    category: "🧺 Lavoir",
    action: "Contemplez ce vestige du patrimoine d'antan au bord de l'eau.",
  },
  {
    query: "étang",
    prefix: "Ronde de l'",
    fallback: "Étang des Brumes",
    category: "🦆 Étang",
    action: "Longez les berges paisibles de cette étendue d'eau.",
  },
  {
    query: "lac",
    prefix: "Cap vers le",
    fallback: "Lac Tranquille",
    category: "🌊 Lac",
    action:
      "Faites le tour de ce point d'eau majeur pour mesurer votre endurance.",
  },
  {
    query: "cascade",
    prefix: "Ascension vers la",
    fallback: "Cascade Sauvage",
    category: "💦 Cascade",
    action: "Approchez le fracas de cette chute d'eau vivifiante.",
  },

  // Reliefs & Panoramas
  {
    query: "point de vue",
    prefix: "Vue depuis le",
    fallback: "Belvédère du Couchant",
    category: "🔭 Point de vue",
    action:
      "Grimpez jusqu'à ce promontoire pour contempler le panorama alentour.",
  },
  {
    query: "belvédère",
    prefix: "Ascension au",
    fallback: "Belvédère Panoramique",
    category: "🏔️ Belvédère",
    action: "Gagnez les hauteurs et dominez le paysage environnant.",
  },
  {
    query: "colline",
    prefix: "Sommet de la",
    fallback: "Colline des Vents",
    category: "⛰️ Colline",
    action: "Rejoignez le faîte de ce relief pour braver le dénivelé.",
  },

  // Patrimoine & Curiosités
  {
    query: "moulin",
    prefix: "Recherche du",
    fallback: "Vieux Moulin",
    category: "🌾 Moulin",
    action: "Partez à la rencontre de cette silhouette remarquable du paysage.",
  },
  {
    query: "pont",
    prefix: "Franchissement du",
    fallback: "Pont Historique",
    category: "🌉 Pont",
    action: "Franchissez ce passage clé qui relie les deux rives.",
  },
  {
    query: "ruines",
    prefix: "Vestiges des",
    fallback: "Ruines Oubliées",
    category: "🧱 Ruines",
    action: "Explorez les pierres ancestrales de cet édifice d'autrefois.",
  },
  {
    query: "château",
    prefix: "Incursion au",
    fallback: "Château des Terres",
    category: "🏰 Château",
    categoryName: "Château",
    action: "Approchez les abords de cette bâtisse historique.",
  },
  {
    query: "chapelle",
    prefix: "Pèlerinage à la",
    fallback: "Chapelle du Sentier",
    category: "⛪ Chapelle",
    action: "Atteignez ce modeste sanctuaire perché au croisement des chemins.",
  },
  {
    query: "calvaire",
    prefix: "Étape au",
    fallback: "Calvaire des Croisées",
    category: "✝️ Calvaire",
    action: "Faites halte à cette croix marquant la croisée des sentiers.",
  },
  {
    query: "monument",
    prefix: "Hommage au",
    fallback: "Monument des Pionniers",
    category: "🏛️ Monument",
    action: "Rejoignez ce haut lieu mémoriel pour valider votre défi.",
  },
];

/**
 * Extrait les points d'intérêts réels rendus sur la carte Mapbox (bois, forêts, églises, mairies, collines, puits...)
 */
/**
 * Extrait les points d'intérêts réels rendus sur la carte Mapbox (bois, forêts, carrières, églises, mairies, collines, puits...)
 * Particulièrement adapté aux villages ruraux (ex: Cuignières) où les POIs sont les bois environnants, le patrimoine local, etc.
 */
export function extractPoisFromMapbox(
  map: mapboxgl.Map | null | undefined,
  userLocation: [number, number],
  preferredMaxKm = 4,
): {
  name: string;
  coordinates: [number, number];
  category?: string;
  customAction?: string;
}[] {
  if (!map) return [];

  const found: {
    name: string;
    coordinates: [number, number];
    category?: string;
    customAction?: string;
  }[] = [];
  const seenNames = new Set<string>();

  const RURAL_KEYWORDS = [
    "bois",
    "forêt",
    "foret",
    "carrière",
    "carriere",
    "terrier",
    "cailloux",
    "mairie",
    "église",
    "eglise",
    "chapelle",
    "calvaire",
    "croix",
    "cimetière",
    "cimetiere",
    "puits",
    "fontaine",
    "source",
    "lavoir",
    "étang",
    "etang",
    "mare",
    "bassin",
    "ruisseau",
    "colline",
    "butte",
    "mont",
    "moulin",
    "château",
    "chateau",
    "ferme",
    "fermette",
    "parc",
    "jardin",
    "verger",
    "haie",
    "bosquet",
    "clairière",
    "clairiere",
    "clos",
  ];

  try {
    const features = map.queryRenderedFeatures();
    for (const f of features) {
      const props = f.properties;
      const rawName =
        props?.name_fr || props?.name || props?.name_en || props?.title;
      if (!rawName || typeof rawName !== "string") continue;
      const name = rawName.trim();
      const lower = name.toLowerCase();

      if (name.length < 2 || seenNames.has(lower)) continue;

      // Ignorer les simples codes de routes ou autoroutes (ex: D916, N31, A1...)
      if (/^[A-Z]\s?\d+$/i.test(name)) continue;

      const layerId = (f.layer?.id || "").toLowerCase();
      // Une rue (« Rue de la Fontaine ») n'est pas un lieu à découvrir.
      if (/road|street|path|transit/.test(layerId)) continue;
      const hasRuralKeyword = RURAL_KEYWORDS.some((kw) => lower.includes(kw));
      const placeClass =
        typeof props?.class === "string" ? props.class : undefined;
      const maki = typeof props?.maki === "string" ? props.maki : undefined;

      // Seuls la nature et le patrimoine comptent : ni commerce ni restaurant.
      const isRelevant =
        !isCommercialMapboxPlace(placeClass, maki) &&
        (hasRuralKeyword ||
          isDiscoveryMapboxPlace(placeClass, maki) ||
          layerId.includes("natural") ||
          layerId.includes("park") ||
          layerId.includes("water") ||
          layerId.includes("wood") ||
          props?.type === "wood");

      if (!isRelevant) continue;

      let coords: [number, number] | null = null;
      if (f.geometry.type === "Point") {
        coords = f.geometry.coordinates as [number, number];
      } else if (f.geometry.type === "Polygon") {
        const polyCoords = f.geometry.coordinates as unknown as number[][][];
        const ring = polyCoords?.[0];
        if (Array.isArray(ring) && ring.length > 0) {
          let sumLng = 0;
          let sumLat = 0;
          for (const pt of ring) {
            sumLng += pt[0];
            sumLat += pt[1];
          }
          coords = [
            Number((sumLng / ring.length).toFixed(6)),
            Number((sumLat / ring.length).toFixed(6)),
          ];
        }
      } else if (f.geometry.type === "MultiPolygon") {
        const multiCoords = f.geometry.coordinates as unknown as number[][][][];
        const firstPolygon = multiCoords?.[0]?.[0];
        if (Array.isArray(firstPolygon) && firstPolygon.length > 0) {
          let sumLng = 0;
          let sumLat = 0;
          for (const pt of firstPolygon) {
            sumLng += pt[0];
            sumLat += pt[1];
          }
          coords = [
            Number((sumLng / firstPolygon.length).toFixed(6)),
            Number((sumLat / firstPolygon.length).toFixed(6)),
          ];
        }
      }

      if (
        coords &&
        typeof coords[0] === "number" &&
        typeof coords[1] === "number"
      ) {
        const dLat = (coords[1] - userLocation[1]) * 111;
        const dLng =
          (coords[0] - userLocation[0]) *
          111 *
          Math.cos((userLocation[1] * Math.PI) / 180);
        const dist = Math.sqrt(dLat * dLat + dLng * dLng);

        // Garder les éléments à une distance réaliste pour l'activité (dès 50m jusqu'à max distance)
        if (dist >= 0.05 && dist <= preferredMaxKm * 2.2) {
          seenNames.add(lower);

          let category = "📍 Lieu remarquable";
          let action = `Rendez-vous à ${name} pour valider votre étape d'exploration.`;

          if (
            lower.includes("bois") ||
            lower.includes("forêt") ||
            lower.includes("foret")
          ) {
            category = "🌲 Bois & Forêts";
            action = `Pénétrez sous la canopée du ${name} et progressez le long des sentiers ombragés.`;
          } else if (
            lower.includes("église") ||
            lower.includes("eglise") ||
            lower.includes("chapelle")
          ) {
            category = "⛪ Patrimoine & Histoire";
            action = `Rejoignez l'édifice ${name}, repère séculaire du village.`;
          } else if (lower.includes("mairie")) {
            category = "🏛️ Cœur de bourg";
            action = `Atteignez la ${name} au centre de la commune pour valider votre passage.`;
          } else if (lower.includes("carrière") || lower.includes("carriere")) {
            category = "⛏️ Vestige du terroir";
            action = `Explorez les abords de l'ancien site de ${name}.`;
          } else if (
            lower.includes("terrier") ||
            lower.includes("cailloux") ||
            lower.includes("colline") ||
            lower.includes("mont")
          ) {
            category = "⛰️ Relief & Sentier";
            action = `Rejoignez les hauteurs de ${name} pour éprouver votre dénivelé.`;
          } else if (
            lower.includes("puits") ||
            lower.includes("fontaine") ||
            lower.includes("source") ||
            lower.includes("lavoir") ||
            lower.includes("mare") ||
            lower.includes("étang") ||
            lower.includes("etang")
          ) {
            category = "💧 Point d'eau & Ruralité";
            action = `Retrouvez ce point d'eau remarquable (${name}) au détour du chemin.`;
          }

          found.push({
            name,
            coordinates: coords,
            category,
            customAction: action,
          });
        }
      }
    }
  } catch (err) {
    console.warn("Erreur extraction features Mapbox :", err);
  }

  return found;
}

/**
 * Génère une quête vers un point d'intérêt proche (forêt, puits, source, belvédère, monument...)
 */
export async function findNearbyPoiTarget(
  origin: [number, number],
  mapboxToken?: string,
  preferredMaxKm = 3,
  mapInstance?: mapboxgl.Map | null,
  excluded: readonly [number, number][] = [],
): Promise<{
  coordinates: [number, number];
  name: string;
  category?: string;
  customAction?: string;
}> {
  const isNew = (coords: [number, number]): boolean =>
    excluded.every((point) => haversineMeters(point, coords) > 30);
  // 1. PRIORITÉ ABSOLUE : Vérifier les éléments réellement visibles sur la carte (bois, églises, mairies, etc.)
  if (mapInstance) {
    const mapPois = extractPoisFromMapbox(
      mapInstance,
      origin,
      preferredMaxKm,
    ).filter((poi) => isNew(poi.coordinates));
    if (mapPois.length > 0) {
      // Trier par pertinence de distance
      const picked = mapPois[Math.floor(Math.random() * mapPois.length)];
      return picked;
    }
  }

  // 2. Tirer au sort quelques catégories d'exploration diversifiées en ligne
  const shuffled = [...POI_EXPLORATION_CATEGORIES].sort(
    () => 0.5 - Math.random(),
  );
  const selectedTypes = shuffled.slice(0, 5);
  // Le trajet réel dépasse la distance à vol d'oiseau d'environ 20 % : un lieu
  // plus lointain donnerait un aller trop long, refusé ensuite.
  const maxStraightKm = preferredMaxKm * 0.85;

  // Recherche de lieux réels correspondants dans le rayon
  for (const poiType of selectedTypes) {
    try {
      const pois = await searchNearbyPointsOfInterest(
        poiType.query,
        origin,
        maxStraightKm,
        mapboxToken,
      );
      if (pois.length > 0) {
        const candidates = pois.filter((poi) => {
          const dLat = (poi.coordinates[1] - origin[1]) * 111;
          const dLng =
            (poi.coordinates[0] - origin[0]) *
            111 *
            Math.cos((origin[1] * Math.PI) / 180);
          const dist = Math.sqrt(dLat * dLat + dLng * dLng);
          return (
            dist >= 0.25 && dist <= maxStraightKm && isNew(poi.coordinates)
          );
        });

        if (candidates.length > 0) {
          const picked =
            candidates[Math.floor(Math.random() * candidates.length)];
          return {
            coordinates: picked.coordinates,
            name: picked.name,
            category: poiType.category,
            customAction: poiType.action,
          };
        }
      }
    } catch (err) {
      console.warn(`Recherche POI "${poiType.query}" ignorée :`, err);
    }
  }

  throw new QuestPoiUnavailableError();
}

export class QuestPoiUnavailableError extends Error {
  constructor() {
    super("Aucun point d’intérêt trouvé à proximité.");
  }
}

/** Distance d'un titre de défi, au dixième de kilomètre : « 5,2 km ». */
function formatTitleDistance(distanceKm: number): string {
  return `${formatMetricNumber(distanceKm, { maximumFractionDigits: 1 })} km`;
}

/**
 * Titre et consigne d'un défi généré, sportifs et neutres : « Boucle de 5,2 km »,
 * « Cap sur : Parc de la Hotoie ». Le titre décrit le parcours, sans récit.
 */
function createQuestLore(
  type: RoutedQuestType,
  distanceKm: number,
  poiName?: string,
  poiCategory?: string,
  customAction?: string,
): { title: string; description: string } {
  const loreConfig = LORE_TEMPLATES[type];
  const action =
    customAction ||
    loreConfig.actions[Math.floor(Math.random() * loreConfig.actions.length)];
  const distance = formatTitleDistance(distanceKm);

  let title: string;
  if (type === "poi") {
    title = poiName ? `Cap sur : ${poiName}` : `Lieu d’intérêt à ${distance}`;
  } else if (type === "loop") {
    title = poiName
      ? `Boucle de ${distance} via ${poiName}`
      : `Boucle de ${distance}`;
  } else {
    title = `Parcours de ${distance}`;
  }

  return { title, description: action };
}

/**
 * Moteur principal : Génère une quête procédurale avec itinéraire complet
 */
export async function generateRandomQuest(
  options: QuestGeneratorOptions,
): Promise<GeneratedQuest> {
  const {
    userLocation,
    targetDistanceKm = 3,
    profile = "pedestrian",
    mapboxToken,
    mapInstance,
  } = options;

  if (options.preferredType === "distance") {
    return {
      id: globalThis.crypto.randomUUID(),
      title: "Distance libre",
      description: `Parcourez ${formatMetricNumber(targetDistanceKm)} km en choisissant votre chemin.`,
      type: "distance",
      difficulty:
        options.dailyReward?.difficulty ??
        getDifficultyFromDistance(targetDistanceKm),
      xpReward:
        options.dailyReward?.rewardXp ??
        computeQuestXp(targetDistanceKm, 0, "distance"),
      origin: userLocation,
      destination: userLocation,
      waypoints: [],
      targetDistanceMeters: targetDistanceKm * 1000,
      route: {
        coordinates: [],
        distanceKm: targetDistanceKm,
        durationMinutes: Math.ceil(
          targetDistanceKm * (profile === "bicycle" ? 4 : 12),
        ),
        elevationGain: 0,
        elevationLoss: 0,
        source: "offline-line",
      },
      createdAt: Date.now(),
    };
  }

  // Déterminer le type de quête
  let questType: RoutedQuestType;
  if (!options.preferredType || options.preferredType === "any") {
    const types: RoutedQuestType[] = ["loop", "poi"];
    questType = types[Math.floor(Math.random() * types.length)];
  } else {
    questType = options.preferredType;
  }

  let waypoints: [number, number][] = [];
  let destination: [number, number] = userLocation;
  let targetPoiName: string | undefined;
  let poiCategory: string | undefined;
  let customPoiAction: string | undefined;
  let isPoiLoop = false;

  switch (questType) {
    case "loop": {
      destination = userLocation;
      if (mapInstance) {
        const localPois = extractPoisFromMapbox(
          mapInstance,
          userLocation,
          targetDistanceKm,
        );
        // Si des POIs sont à proximité, 50% de chance d'intégrer le POI comme jalon de la boucle
        if (localPois.length > 0 && Math.random() > 0.4) {
          const picked =
            localPois[Math.floor(Math.random() * localPois.length)];
          targetPoiName = picked.name;
          poiCategory = picked.category;
          customPoiAction = `Gagnez ${picked.name} puis complétez la boucle par les sentiers alternatifs sans faire demi-tour.`;
          waypoints = generatePoiLoopWaypoints(
            userLocation,
            picked.coordinates,
            targetDistanceKm,
          );
          isPoiLoop = true;
          break;
        } else if (localPois.length > 0) {
          const picked =
            localPois[Math.floor(Math.random() * localPois.length)];
          targetPoiName = picked.name;
          poiCategory = picked.category;
        }
      }

      waypoints = generateLoopWaypoints(userLocation, targetDistanceKm);
      break;
    }

    case "poi": {
      if (!options.poiTarget) options.onProgress?.("finding-target");
      const poiTarget =
        options.poiTarget ??
        (await findNearbyPoiTarget(
          userLocation,
          mapboxToken,
          targetDistanceKm,
          mapInstance,
        ));
      targetPoiName = poiTarget.name;
      poiCategory = poiTarget.category;
      customPoiAction = poiTarget.customAction;
      destination = poiTarget.coordinates;
      waypoints = [userLocation, poiTarget.coordinates];
      break;
    }

    case "linear":
    default: {
      const bearing = Math.random() * 360;
      // Pour une route réelle, la distance à vol d'oiseau est ~0.75 de la distance de route
      const straightDist = targetDistanceKm * 0.75;
      destination = projectPoint(userLocation, straightDist, bearing);
      waypoints = [userLocation, destination];
      break;
    }
  }

  // Calcul du tracé réel via Mapbox Directions / OSRM
  options.onProgress?.("routing");
  let route = await fetchMultiPointRoute(waypoints, {
    accessToken: mapboxToken,
    costing: profile,
  });

  // Phase 2 : Détection et élimination des allers-retours / superpositions de tracé
  if (
    questType === "loop" &&
    route.coordinates &&
    route.coordinates.length >= 10
  ) {
    const overlap = detectRouteOverlap(route.coordinates);

    // Si une superposition significative est détectée (demi-tour sur la même rue)
    if (overlap.hasSignificantOverlap) {
      options.onProgress?.("refining");
      // Stratégie 1 : Décaler et écarter latéralement les sommets vers l'extérieur
      const widenedWaypoints = widenWaypointsOnOverlap(
        waypoints,
        userLocation,
        1.35,
      );

      try {
        const widenedRoute = await fetchMultiPointRoute(widenedWaypoints, {
          accessToken: mapboxToken,
          costing: profile,
        });

        const newOverlap = detectRouteOverlap(widenedRoute.coordinates);
        // Si le décalage améliore l'anti-aller-retour, on retient ce tracé élargi
        if (newOverlap.overlapRatio < overlap.overlapRatio) {
          route = widenedRoute;
          waypoints = widenedWaypoints;
        } else if (newOverlap.hasSignificantOverlap && !isPoiLoop) {
          // Stratégie 2 : Pivoter l'axe de la boucle de 60° pour explorer un quartier avec un meilleur maillage
          const rotatedWaypoints = generateLoopWaypoints(
            userLocation,
            targetDistanceKm,
            1.0,
            (Math.random() * 360 + 60) % 360,
          );
          const rotatedRoute = await fetchMultiPointRoute(rotatedWaypoints, {
            accessToken: mapboxToken,
            costing: profile,
          });
          const rotOverlap = detectRouteOverlap(rotatedRoute.coordinates);
          if (rotOverlap.overlapRatio < overlap.overlapRatio) {
            route = rotatedRoute;
            waypoints = rotatedWaypoints;
          }
        }
      } catch (err) {
        console.warn("Optimisation anti-aller-retour ignorée :", err);
      }
    }
  }

  // Phase 3 : Calibration dynamique de distance pour les boucles si l'écart dépasse 22%
  if (
    questType === "loop" &&
    !isPoiLoop &&
    targetDistanceKm >= 1.0 &&
    route.distanceKm > 0.3
  ) {
    const errorRatio =
      Math.abs(route.distanceKm - targetDistanceKm) / targetDistanceKm;
    if (errorRatio > 0.22) {
      options.onProgress?.("refining");
      const correction = targetDistanceKm / route.distanceKm;
      const clampedScale = Math.max(0.6, Math.min(1.7, correction));
      const calibratedWaypoints = generateLoopWaypoints(
        userLocation,
        targetDistanceKm,
        clampedScale,
      );

      try {
        const calibratedRoute = await fetchMultiPointRoute(
          calibratedWaypoints,
          {
            accessToken: mapboxToken,
            costing: profile,
          },
        );

        // Garder la nouvelle route si elle est plus proche de la distance demandée
        if (
          Math.abs(calibratedRoute.distanceKm - targetDistanceKm) <
          Math.abs(route.distanceKm - targetDistanceKm)
        ) {
          route = calibratedRoute;
          waypoints = calibratedWaypoints;
        }
      } catch (err) {
        console.warn("Recalibration de distance ignorée :", err);
      }
    }
  }

  const difficulty =
    options.dailyReward?.difficulty ??
    getDifficultyFromDistance(route.distanceKm);
  const xpReward =
    options.dailyReward?.rewardXp ??
    computeQuestXp(route.distanceKm, route.elevationGain, questType);
  const lore = createQuestLore(
    questType,
    route.distanceKm,
    // Une boucle ne cite un lieu que si son tracé y passe vraiment.
    questType === "loop" && !isPoiLoop ? undefined : targetPoiName,
    poiCategory,
    customPoiAction,
  );

  return {
    id: `quest-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    title: lore.title,
    description: lore.description,
    type: questType,
    difficulty,
    xpReward,
    origin: userLocation,
    destination,
    waypoints,
    targetPoiName,
    route,
    createdAt: Date.now(),
  };
}
