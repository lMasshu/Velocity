/**
 * Service de recherche et géocodage de points d'intérêt (POI) via l'API Mapbox Geocoding v5
 * Inclut un fallback intelligent avec les lieux majeurs et l'API OSM Nominatim.
 */

export interface PoiResult {
  id: string;
  name: string;
  placeName: string;
  coordinates: [number, number]; // [lng, lat]
  category?: string;
}

interface MapboxFeature {
  id: string;
  text?: string;
  place_name: string;
  center: [number, number];
  place_type?: string[];
  properties?: {
    category?: string;
    maki?: string;
  };
  context?: { id: string; text: string }[];
}

interface OpenMeteoGeocodingResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  elevation?: number;
  country?: string;
  admin1?: string;
  admin2?: string;
  postcodes?: string[];
}

interface OsmNominatimItem {
  place_id: number;
  name?: string;
  display_name: string;
  lon: string;
  lat: string;
  class?: string;
  type?: string;
}

/**
 * Recherche des points d'intérêt ou adresses
 */
export async function searchPointsOfInterest(
  query: string,
  token?: string,
  proximity?: [number, number],
): Promise<PoiResult[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  // 1. Moteur Open-Meteo Geocoding en priorité (Gratuit, rapide, sans quota Mapbox, altitude incluse)
  try {
    const openMeteoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      cleanQuery,
    )}&count=6&language=fr&format=json`;
    const res = await fetch(openMeteoUrl);
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results) && data.results.length > 0) {
        return (data.results as OpenMeteoGeocodingResult[]).map((item) => {
          const parts = [item.name, item.admin1, item.country].filter(Boolean);
          const placeName = parts.join(", ");
          const elevTag =
            item.elevation !== undefined
              ? ` • ${Math.round(item.elevation)}m alt.`
              : "";
          return {
            id: `om-${item.id}`,
            name: item.name,
            placeName,
            coordinates: [item.longitude, item.latitude],
            category: `📍 Ville / Lieu${elevTag}`,
          };
        });
      }
    }
  } catch (err) {
    console.warn("Erreur Open-Meteo Geocoding :", err);
  }

  // 2. Bascule vers Mapbox Geocoding (adresses précises, POIs spécifiques si un token est fourni)
  if (token) {
    try {
      const proximityParam = proximity
        ? `&proximity=${proximity[0]},${proximity[1]}`
        : "";
      const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        cleanQuery,
      )}.json?access_token=${encodeURIComponent(
        token,
      )}&types=poi,address,neighborhood,place&language=fr${proximityParam}&limit=6`;

      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data.features && data.features.length > 0) {
          return (data.features as MapboxFeature[]).map((feat) => {
            const category =
              feat.properties?.category ||
              (feat.place_type && feat.place_type[0] === "poi"
                ? "📍 Lieu d'intérêt"
                : "🗺️ Adresse");
            return {
              id: feat.id,
              name: feat.text || feat.place_name,
              placeName: feat.place_name,
              coordinates: feat.center,
              category,
            };
          });
        }
      }
    } catch (e) {
      console.warn("Erreur requête Mapbox Geocoding :", e);
    }
  }

  // 3. Fallback Nominatim (OpenStreetMap)
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      cleanQuery,
    )}&addressdetails=1&limit=6&accept-language=fr`;
    const res = await fetch(nominatimUrl);
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) {
        return (list as OsmNominatimItem[]).map((item) => ({
          id: `osm-${item.place_id}`,
          name: item.name || item.display_name.split(",")[0],
          placeName: item.display_name,
          coordinates: [parseFloat(item.lon), parseFloat(item.lat)],
          category: item.type ? `📍 ${item.type}` : "📍 Lieu",
        }));
      }
    }
  } catch (err) {
    console.warn("Erreur fallback OSM Nominatim :", err);
  }

  // Aucun moteur n'a répondu : pas de lieu inventé, la recherche reste vide.
  return [];
}

/**
 * Types OpenStreetMap acceptés pour un défi Découverte : nature, eau et
 * patrimoine. Une classe absente ou une valeur hors liste (commerce,
 * restaurant, salle de sport…) est refusée ; `true` accepte toute la classe.
 */
const DISCOVERY_OSM_TYPES: Record<string, true | readonly string[]> = {
  natural: true,
  waterway: true,
  water: true,
  historic: true,
  leisure: ["park", "garden", "nature_reserve", "common"],
  tourism: ["viewpoint", "attraction", "artwork", "museum", "picnic_site"],
  amenity: [
    "fountain",
    "lavoir",
    "place_of_worship",
    "drinking_water",
    "water_point",
  ],
  man_made: [
    "bridge",
    "windmill",
    "watermill",
    "water_well",
    "lighthouse",
    "tower",
  ],
  building: ["church", "chapel", "cathedral"],
  boundary: ["protected_area", "national_park"],
  landuse: ["forest", "meadow"],
};

export function isDiscoveryOsmPlace(osmClass?: string, type?: string): boolean {
  const accepted = osmClass ? DISCOVERY_OSM_TYPES[osmClass] : undefined;
  return accepted === true || (!!type && !!accepted?.includes(type));
}

/** Catégories et icônes Mapbox (en anglais) d'un lieu naturel ou patrimonial. */
const DISCOVERY_MAPBOX_PATTERN =
  /park|garden|nature|forest|wood|lake|pond|river|water|beach|mountain|hill|peak|viewpoint|scenic|historic|monument|memorial|castle|ruin|church|chapel|cathedral|worship|religio|landmark|landform|wetland|museum|fountain|bridge|mill/;
const COMMERCIAL_MAPBOX_PATTERN =
  /restaurant|food|parking|caf[eé]|bar\b|pub|shop|store|grocery|supermarket|bakery|hotel|lodging|fuel|car\b|bank|pharmacy|fitness|gym/;

export function isCommercialMapboxPlace(
  category?: string,
  maki?: string,
): boolean {
  return COMMERCIAL_MAPBOX_PATTERN.test(
    `${category ?? ""} ${maki ?? ""}`.toLowerCase(),
  );
}

export function isDiscoveryMapboxPlace(
  category?: string,
  maki?: string,
): boolean {
  return (
    DISCOVERY_MAPBOX_PATTERN.test(
      `${category ?? ""} ${maki ?? ""}`.toLowerCase(),
    ) && !isCommercialMapboxPlace(category, maki)
  );
}

/**
 * Lieux naturels ou patrimoniaux portant ce mot dans un carré de `radiusKm`
 * autour d'`origin` (ni commerce ni restaurant).
 * Contrairement à `searchPointsOfInterest`, la zone est imposée au moteur :
 * une recherche mondiale « lavoir » ne renvoie presque jamais un lieu proche.
 */
export async function searchNearbyPointsOfInterest(
  query: string,
  origin: [number, number],
  radiusKm: number,
  token?: string,
): Promise<PoiResult[]> {
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.cos((origin[1] * Math.PI) / 180));
  const [west, south, east, north] = [
    origin[0] - dLng,
    origin[1] - dLat,
    origin[0] + dLng,
    origin[1] + dLat,
  ].map((value) => value.toFixed(5));

  if (token) {
    try {
      const response = await fetch(
        `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
          query,
        )}.json?access_token=${encodeURIComponent(
          token,
        )}&types=poi&language=fr&proximity=${origin[0]},${origin[1]}&bbox=${west},${south},${east},${north}&limit=10`,
      );
      if (response.ok) {
        const data = (await response.json()) as { features?: MapboxFeature[] };
        const features = (data.features ?? []).filter((feat) =>
          isDiscoveryMapboxPlace(
            feat.properties?.category,
            feat.properties?.maki,
          ),
        );
        if (features.length)
          return features.map((feat) => ({
            id: feat.id,
            name: feat.text || feat.place_name,
            placeName: feat.place_name,
            coordinates: feat.center,
            category: feat.properties?.category,
          }));
      }
    } catch (error) {
      console.warn("Recherche Mapbox autour du joueur impossible :", error);
    }
  }

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
        query,
      )}&viewbox=${west},${north},${east},${south}&bounded=1&limit=10&accept-language=fr`,
    );
    if (response.ok) {
      const list = (await response.json()) as OsmNominatimItem[];
      if (Array.isArray(list))
        return list
          .filter((item) => isDiscoveryOsmPlace(item.class, item.type))
          .map((item) => ({
            id: `osm-${item.place_id}`,
            name: item.name || item.display_name.split(",")[0],
            placeName: item.display_name,
            coordinates: [parseFloat(item.lon), parseFloat(item.lat)],
            category: item.type ? `📍 ${item.type}` : "📍 Lieu",
          }));
    }
  } catch (error) {
    console.warn(
      "Recherche OpenStreetMap autour du joueur impossible :",
      error,
    );
  }
  return [];
}

/**
 * Nom court d'un lieu (« Quai Victor Augagneur, Lyon ») d'après ses coordonnées,
 * sans numéro de rue. `null` sans jeton Mapbox, sans résultat ou en cas d'erreur.
 */
export async function reversePlaceName(
  [longitude, latitude]: [number, number],
  token: string | undefined,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!token) return null;
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${longitude},${latitude}.json?access_token=${encodeURIComponent(
    token,
  )}&types=poi,address,neighborhood,locality,place&language=fr&limit=1`;
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return null;
    const data = (await response.json()) as { features?: MapboxFeature[] };
    const feature = data.features?.[0];
    if (!feature?.text) return null;
    const city = feature.context?.find((item) =>
      item.id.startsWith("place."),
    )?.text;
    return city && city !== feature.text
      ? `${feature.text}, ${city}`
      : feature.text;
  } catch {
    return null;
  }
}
