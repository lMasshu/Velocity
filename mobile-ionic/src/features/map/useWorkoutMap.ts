import { useIonViewDidEnter } from "@ionic/react";
import mapboxgl from "mapbox-gl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LiveRaid } from "../../data/liveRaid";
import { useDeviceHeading } from "../../hooks/useDeviceHeading";
import { useThemeMode } from "../../hooks/useThemeMode";
import { mapMarkerHtml, mapMarkerOrDefault } from "../../services/mapMarkers";
import { addRouteArrowLayer } from "../../services/mapRouteArrows";
import { createQuestMarkerElement } from "../../services/questMarker";
import { createWorkoutTrackFeature } from "../../services/workoutTrack";
import type { ActiveWorkoutMetrics } from "../recording/useActiveWorkout";

// Coordonnées de repli initial si GPS indisponible (Paris Centre)
export const DEFAULT_MAP_CENTER: [number, number] = [2.3522, 48.8566];

type MapTheme = "outdoors" | "dark" | "streets" | "satellite";

const MAP_STYLES: Record<MapTheme, string> = {
  outdoors: "mapbox://styles/mapbox/outdoors-v12",
  dark: "mapbox://styles/mapbox/dark-v11",
  streets: "mapbox://styles/mapbox/streets-v12",
  satellite: "mapbox://styles/mapbox/satellite-streets-v12",
};

function createRasterStyle(
  tiles: string[],
  attribution: string,
): mapboxgl.Style {
  return {
    version: 8,
    sources: {
      "raster-tiles": {
        type: "raster",
        tiles,
        tileSize: 256,
        attribution,
      },
    },
    layers: [
      {
        id: "raster-layer",
        type: "raster",
        source: "raster-tiles",
        minzoom: 0,
        maxzoom: 20,
      },
    ],
  };
}

const FALLBACK_STYLES: Record<MapTheme, mapboxgl.Style> = {
  outdoors: createRasterStyle(
    [
      "https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
      "https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
      "https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png",
    ],
    "&copy; OpenStreetMap contributors &copy; CARTO",
  ),
  dark: createRasterStyle(
    [
      "https://a.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png",
      "https://b.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png",
      "https://c.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png",
    ],
    "&copy; OpenStreetMap contributors &copy; CARTO",
  ),
  streets: createRasterStyle(
    ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
    "&copy; OpenStreetMap contributors",
  ),
  satellite: createRasterStyle(
    [
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    ],
    "&copy; Esri, USGS",
  ),
};

// Flèche orientée par le cap du téléphone, pastille neutre sans cap fiable.
// Avec rotationAlignment "map", la rotation part du nord de la carte : la
// flèche garde sa direction géographique quand la carte pivote.
function showMarkerHeading(marker: mapboxgl.Marker, heading: number | null) {
  marker.getElement().classList.toggle("has-heading", heading !== null);
  marker.setRotation(heading ?? 0);
}

export interface WorkoutMapOptions {
  currentPosition: ActiveWorkoutMetrics["currentPosition"];
  trackSegments: ActiveWorkoutMetrics["trackSegments"];
  status: ActiveWorkoutMetrics["status"];
  liveRaids: LiveRaid[] | undefined;
  /** La carte est à l'écran : le cap du téléphone n'est écouté que dans ce cas. */
  visible: boolean;
}

/**
 * Pilotage de Mapbox pour l'écran Enregistrer : création de la carte, styles,
 * tracés, marqueurs et suivi du joueur. La sortie elle-même (GPS, pauses,
 * sauvegarde) reste dans useActiveWorkout : elle continue sans cette carte.
 */
export function useWorkoutMap({
  currentPosition,
  trackSegments,
  status,
  liveRaids,
  visible,
}: WorkoutMapOptions) {
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const mapInstance = useRef<mapboxgl.Map | null>(null);
  const workoutPlayerMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const questDestinationMarkerRef = useRef<mapboxgl.Marker | null>(null);
  /** Itinéraire affiché, en morceaux : un parcours de la bibliothèque peut en avoir plusieurs. */
  const currentRouteRef = useRef<[number, number][][]>([]);
  const trackSegmentsRef = useRef(trackSegments);
  trackSegmentsRef.current = trackSegments;

  // Synchronisation dynamique avec le thème Lime Frost (Clair / Sombre)
  const { resolvedMapTheme, mapMarker } = useThemeMode();
  const isDark = resolvedMapTheme === "dark";
  const [activeTheme, setActiveTheme] = useState<MapTheme>(() =>
    isDark ? "dark" : "outdoors",
  );
  const activeThemeRef = useRef<MapTheme>(isDark ? "dark" : "outdoors");

  // Centrage & Suivi automatique du joueur (Follow-me)
  const hasInitialCenteredRef = useRef(false);
  const [isTrackingUser, setIsTrackingUser] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const token = (
    (import.meta.env.VITE_MAPBOX_TOKEN as string | undefined) ||
    (import.meta.env.MAPBOX_TOKEN as string | undefined) ||
    ""
  ).trim();

  useIonViewDidEnter(() => {
    if (mapInstance.current) {
      mapInstance.current.resize();
      setTimeout(() => mapInstance.current?.resize(), 150);
      setTimeout(() => mapInstance.current?.resize(), 400);
    }
  });

  // Résolution du style Mapbox selon le thème
  const getStyleForTheme = useCallback(
    (theme: MapTheme): string | mapboxgl.Style => {
      if (token) {
        return MAP_STYLES[theme] || MAP_STYLES.outdoors;
      }
      return FALLBACK_STYLES[theme] || FALLBACK_STYLES.outdoors;
    },
    [token],
  );

  // Synchronisation dynamique avec le mode clair / sombre Lime Frost
  useEffect(() => {
    const nextTheme: MapTheme = isDark ? "dark" : "outdoors";
    setActiveTheme(nextTheme);
    activeThemeRef.current = nextTheme;
    if (mapInstance.current) {
      mapInstance.current.setStyle(getStyleForTheme(nextTheme));
    }
  }, [isDark, getStyleForTheme]);

  useEffect(() => {
    activeThemeRef.current = activeTheme;
  }, [activeTheme]);

  // Tracé GeoJSON dynamique de l'itinéraire (quête ou parcours suivi)
  const renderRouteOnMap = useCallback((lines: [number, number][][]) => {
    const map = mapInstance.current;
    if (!map) return;

    const render = () => {
      if (!map) return;
      const geojsonData: GeoJSON.Feature<GeoJSON.MultiLineString> = {
        type: "Feature",
        properties: {},
        geometry: {
          type: "MultiLineString",
          coordinates: lines,
        },
      };

      const existingSource = map.getSource("route-source") as
        mapboxgl.GeoJSONSource | undefined;

      if (existingSource) {
        existingSource.setData(geojsonData);
      } else {
        map.addSource("route-source", {
          type: "geojson",
          data: geojsonData,
        });

        map.addLayer({
          id: "route-casing",
          type: "line",
          source: "route-source",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#020617",
            "line-width": 8,
            "line-opacity": 0.95,
          },
        });

        map.addLayer({
          id: "route-line",
          type: "line",
          source: "route-source",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#aff33e",
            "line-width": 5,
            "line-opacity": 1,
          },
        });

        addRouteArrowLayer(map, "route-source");
      }
    };

    if (map.isStyleLoaded()) {
      render();
    } else {
      map.once("style.load", render);
    }
  }, []);

  // Rendu du tracé en direct de la course du joueur (GeoJSON Lime Frost vert électrique)
  const renderWorkoutTrackOnMap = useCallback(
    (segments: [number, number][][]) => {
      const map = mapInstance.current;
      if (!map) return;

      const render = () => {
        if (!map) return;
        const geojsonData = createWorkoutTrackFeature(segments);

        const existingSource = map.getSource("workout-live-source") as
          mapboxgl.GeoJSONSource | undefined;

        if (existingSource) {
          existingSource.setData(geojsonData);
        } else {
          map.addSource("workout-live-source", {
            type: "geojson",
            data: geojsonData,
          });

          // Casing sombre
          map.addLayer({
            id: "workout-live-casing",
            type: "line",
            source: "workout-live-source",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#020617",
              "line-width": 8,
              "line-opacity": 0.95,
            },
          });

          // Tracé principal Lime Frost
          map.addLayer({
            id: "workout-live-line",
            type: "line",
            source: "workout-live-source",
            layout: { "line-join": "round", "line-cap": "round" },
            paint: {
              "line-color": "#aff33e",
              "line-width": 4.5,
              "line-opacity": 1,
            },
          });
        }
      };

      if (map.isStyleLoaded()) {
        render();
      } else {
        map.once("style.load", render);
      }
    },
    [],
  );

  // Initialisation de Mapbox GL
  useEffect(() => {
    if (!mapContainer.current) return;

    if (token) {
      mapboxgl.accessToken = token;
    }

    const initialStyle = getStyleForTheme(activeTheme);
    const initialCenter = currentPosition?.coords || DEFAULT_MAP_CENTER;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: initialStyle,
      center: initialCenter,
      zoom: 15,
      fadeDuration: 0,
    });

    mapInstance.current = map;

    // Si l'utilisateur manipule manuellement la carte, désactiver le suivi automatique
    map.on("dragstart", () => {
      setIsTrackingUser(false);
    });

    // Rechargement des sources de tracés lors d'un changement de style
    map.on("style.load", () => {
      setLoadError(null);
      if (currentRouteRef.current.length > 0) {
        renderRouteOnMap(currentRouteRef.current);
      }
      renderWorkoutTrackOnMap(trackSegmentsRef.current);
    });

    map.on("load", () => {
      setLoadError(null);
      map.resize();
    });

    map.on("error", (e) => {
      console.warn("Mapbox error:", e);
      const errMsg = e.error?.message || "";
      if (
        errMsg.includes("401") ||
        errMsg.includes("403") ||
        errMsg.includes("Unauthorized") ||
        errMsg.includes("Forbidden") ||
        errMsg.includes("access token")
      ) {
        setLoadError("Mode carte libre actif (CARTO / OpenStreetMap).");
        setTimeout(() => setLoadError(null), 4500);
        const fallback =
          FALLBACK_STYLES[activeThemeRef.current] || FALLBACK_STYLES.outdoors;
        map.setStyle(fallback);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(mapContainer.current);

    return () => {
      resizeObserver.disconnect();
      if (workoutPlayerMarkerRef.current) {
        workoutPlayerMarkerRef.current.remove();
        workoutPlayerMarkerRef.current = null;
      }
      if (questDestinationMarkerRef.current) {
        questDestinationMarkerRef.current.remove();
        questDestinationMarkerRef.current = null;
      }
      map.remove();
      mapInstance.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, getStyleForTheme]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !liveRaids) return;
    const render = () => {
      const data: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: liveRaids.flatMap(({ zone, id }) =>
          zone ? [{ type: "Feature", geometry: zone, properties: { id } }] : [],
        ),
      };
      const source = map.getSource<mapboxgl.GeoJSONSource>("raid-zones");
      if (source) source.setData(data);
      else {
        map.addSource("raid-zones", { type: "geojson", data });
        map.addLayer({
          id: "raid-zones",
          type: "line",
          source: "raid-zones",
          paint: {
            "line-color": "#facc15",
            "line-width": 2,
            "line-dasharray": [2, 2],
          },
        });
      }
    };
    if (map.isStyleLoaded()) render();
    map.on("style.load", render);
    return () => {
      map.off("style.load", render);
    };
  }, [liveRaids, token, getStyleForTheme]);

  // Centrage automatique initial et suivi en direct
  useEffect(() => {
    const map = mapInstance.current;
    if (!map || !currentPosition) return;

    const coords = currentPosition.coords;

    if (!hasInitialCenteredRef.current) {
      hasInitialCenteredRef.current = true;
      map.flyTo({
        center: coords,
        zoom: 15.5,
        duration: 1200,
      });
    } else if (isTrackingUser && status === "recording") {
      map.easeTo({
        center: coords,
        duration: 600,
      });
    }
  }, [currentPosition, isTrackingUser, status]);

  // Mise à jour du tracé de course en direct sur la carte
  useEffect(() => {
    renderWorkoutTrackOnMap(trackSegments);
  }, [trackSegments, renderWorkoutTrackOnMap]);

  // Cap du téléphone, écouté seulement quand la carte et le marqueur sont visibles.
  // Il est appliqué directement au marqueur, sans rendu React à chaque relevé.
  const headingRef = useRef<number | null>(null);
  const showHeading = useCallback((heading: number | null) => {
    headingRef.current = heading;
    const marker = workoutPlayerMarkerRef.current;
    if (marker) showMarkerHeading(marker, heading);
  }, []);
  useDeviceHeading(visible && currentPosition !== null, showHeading);

  // Marqueur choisi dans Apparence (#168) : redessiné sur place s'il change pendant la sortie.
  const markerHtml = mapMarkerHtml(mapMarkerOrDefault(mapMarker));
  const markerHtmlRef = useRef(markerHtml);
  useEffect(() => {
    markerHtmlRef.current = markerHtml;
    const marker = workoutPlayerMarkerRef.current;
    if (marker) marker.getElement().innerHTML = markerHtml;
  }, [markerHtml]);

  // Pastille du joueur animée en direct sur la carte
  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return;

    if (!currentPosition) {
      if (workoutPlayerMarkerRef.current) {
        workoutPlayerMarkerRef.current.remove();
        workoutPlayerMarkerRef.current = null;
      }
      return;
    }

    if (!workoutPlayerMarkerRef.current) {
      const el = document.createElement("div");
      el.className = "workout-player-marker";
      el.innerHTML = markerHtmlRef.current;
      const marker = new mapboxgl.Marker({
        element: el,
        rotationAlignment: "map",
      })
        .setLngLat(currentPosition.coords)
        .addTo(map);
      workoutPlayerMarkerRef.current = marker;
      if (headingRef.current !== null) {
        showMarkerHeading(marker, headingRef.current);
      }
    } else {
      workoutPlayerMarkerRef.current.setLngLat(currentPosition.coords);
    }
  }, [currentPosition]);

  // Bouton "Me localiser / Suivre"
  const locateMe = () => {
    setIsTrackingUser(true);
    if (currentPosition && mapInstance.current) {
      mapInstance.current.flyTo({
        center: currentPosition.coords,
        zoom: 15.5,
        duration: 800,
      });
    }
  };

  /**
   * Affiche un itinéraire (parcours suivi ou quête), en un ou plusieurs morceaux, et, si
   * demandé, cadre la carte dessus.
   */
  const showRoute = useCallback(
    (lines: [number, number][][], fit: boolean) => {
      currentRouteRef.current = lines;
      const map = mapInstance.current;
      if (!map) return;
      renderRouteOnMap(lines);
      const coords = lines.flat();
      if (!fit || coords.length === 0) return;
      const bounds = new mapboxgl.LngLatBounds(coords[0], coords[0]);
      for (const coord of coords) bounds.extend(coord);
      map.fitBounds(bounds, {
        padding: { top: 120, bottom: 200, left: 50, right: 50 },
        maxZoom: 16,
        duration: 1200,
      });
    },
    [renderRouteOnMap],
  );

  const clearQuestDestination = useCallback(() => {
    if (questDestinationMarkerRef.current) {
      questDestinationMarkerRef.current.remove();
      questDestinationMarkerRef.current = null;
    }
  }, []);

  /** Efface l'itinéraire affiché et le marqueur d'objectif de quête. */
  const clearRoute = useCallback(() => {
    currentRouteRef.current = [];
    renderRouteOnMap([]);
    clearQuestDestination();
  }, [renderRouteOnMap, clearQuestDestination]);

  /** Marqueur de l'objectif d'une quête vers un point d'intérêt. */
  const showQuestDestination = useCallback(
    (title: string, destination: [number, number]) => {
      const map = mapInstance.current;
      if (!map) return;
      clearQuestDestination();
      questDestinationMarkerRef.current = new mapboxgl.Marker({
        element: createQuestMarkerElement(title),
      })
        .setLngLat(destination)
        .addTo(map);
    },
    [clearQuestDestination],
  );

  return {
    mapContainer,
    mapInstance,
    token,
    loadError,
    dismissLoadError: () => setLoadError(null),
    isTrackingUser,
    locateMe,
    showRoute,
    clearRoute,
    showQuestDestination,
  };
}
