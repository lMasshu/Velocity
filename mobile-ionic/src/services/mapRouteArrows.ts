import type mapboxgl from "mapbox-gl";

export const ROUTE_ARROW_IMAGE_ID = "route-arrow";
export const ROUTE_ARROW_LAYER_ID = "route-arrows";
export const ROUTE_ARROW_SPACING = 55;
export const ROUTE_ARROW_SIZE = 24;
export const ROUTE_ARROW_PIXEL_RATIO = 2;

/**
 * Dessine un chevron orienté vers la droite dans un repère de 24 × 24 px.
 * Avec `icon-rotation-alignment: "map"`, Mapbox le fait pivoter dans le sens
 * de parcours de la ligne.
 */
export function drawRouteArrow(context: CanvasRenderingContext2D): void {
  context.strokeStyle = "#020617";
  context.lineWidth = 4.5;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(8, 6.5);
  context.lineTo(18, 12);
  context.lineTo(8, 17.5);
  context.stroke();
  context.strokeStyle = "#aff33e";
  context.lineWidth = 2.5;
  context.stroke();
}

/**
 * Rasterise le chevron à 2× pour rester net sur les écrans haute densité.
 * Retourne `null` quand le canevas 2D n'est pas disponible.
 */
export function createRouteArrowImage(): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = ROUTE_ARROW_SIZE * ROUTE_ARROW_PIXEL_RATIO;
  canvas.height = ROUTE_ARROW_SIZE * ROUTE_ARROW_PIXEL_RATIO;

  const context = canvas.getContext("2d");
  if (!context) return null;

  context.scale(ROUTE_ARROW_PIXEL_RATIO, ROUTE_ARROW_PIXEL_RATIO);
  drawRouteArrow(context);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * Pose l'image puis la couche de chevrons sur une source de tracé.
 * Idempotent : la couche n'est jamais dupliquée, et un style rechargé
 * (changement de thème) retrouve son image.
 */
export function addRouteArrowLayer(
  map: mapboxgl.Map,
  sourceId: string,
  createImage: () => ImageData | null = createRouteArrowImage,
): boolean {
  if (map.getLayer(ROUTE_ARROW_LAYER_ID)) return false;

  if (!map.hasImage(ROUTE_ARROW_IMAGE_ID)) {
    const image = createImage();
    if (!image) return false;
    map.addImage(ROUTE_ARROW_IMAGE_ID, image, {
      pixelRatio: ROUTE_ARROW_PIXEL_RATIO,
    });
  }

  map.addLayer({
    id: ROUTE_ARROW_LAYER_ID,
    type: "symbol",
    source: sourceId,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": ROUTE_ARROW_SPACING,
      "icon-image": ROUTE_ARROW_IMAGE_ID,
      "icon-rotation-alignment": "map",
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-padding": 0,
    },
  });

  return true;
}
