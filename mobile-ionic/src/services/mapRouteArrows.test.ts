import { describe, expect, it, vi } from "vitest";
import type mapboxgl from "mapbox-gl";
import {
  ROUTE_ARROW_IMAGE_ID,
  ROUTE_ARROW_LAYER_ID,
  ROUTE_ARROW_SPACING,
  addRouteArrowLayer,
  drawRouteArrow,
} from "./mapRouteArrows";

const fakeImage = {
  width: 48,
  height: 48,
  data: new Uint8ClampedArray(48 * 48 * 4),
} as unknown as ImageData;

interface FakeMap {
  getLayer: ReturnType<typeof vi.fn>;
  hasImage: ReturnType<typeof vi.fn>;
  addImage: ReturnType<typeof vi.fn>;
  addLayer: ReturnType<typeof vi.fn>;
}

function fakeMap(options: { layer?: unknown; image?: unknown } = {}): FakeMap {
  return {
    getLayer: vi.fn(() => options.layer),
    hasImage: vi.fn(() => Boolean(options.image)),
    addImage: vi.fn(),
    addLayer: vi.fn(),
  };
}

function fakeContext() {
  return {
    strokeStyle: "",
    lineWidth: 0,
    lineCap: "",
    lineJoin: "",
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
  };
}

describe("drawRouteArrow", () => {
  it("trace un chevron sombre pointant vers la droite", () => {
    const context = fakeContext();

    drawRouteArrow(context as unknown as CanvasRenderingContext2D);

    expect(context.strokeStyle).toBe("#020617");
    expect(context.lineWidth).toBe(3.5);
    expect(context.lineCap).toBe("round");
    expect(context.moveTo).toHaveBeenCalledWith(14, 6.5);
    expect(context.lineTo).toHaveBeenNthCalledWith(1, 24, 12);
    expect(context.lineTo).toHaveBeenNthCalledWith(2, 14, 17.5);
    expect(context.stroke).toHaveBeenCalledTimes(1);
  });
});

describe("addRouteArrowLayer", () => {
  it("ajoute l'image puis la couche symbol alignée sur la ligne", () => {
    const map = fakeMap();

    const added = addRouteArrowLayer(
      map as unknown as mapboxgl.Map,
      "route-source",
      () => fakeImage,
    );

    expect(added).toBe(true);
    expect(map.addImage).toHaveBeenCalledWith(ROUTE_ARROW_IMAGE_ID, fakeImage, {
      pixelRatio: 2,
    });
    expect(map.addLayer).toHaveBeenCalledWith({
      id: ROUTE_ARROW_LAYER_ID,
      type: "symbol",
      source: "route-source",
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
  });

  it("ne fait rien quand le canevas est indisponible", () => {
    const map = fakeMap();

    const added = addRouteArrowLayer(
      map as unknown as mapboxgl.Map,
      "route-source",
      () => null,
    );

    expect(added).toBe(false);
    expect(map.addImage).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
  });

  it("ne duplique ni l'image ni la couche après un rechargement de style", () => {
    const map = fakeMap({ layer: {}, image: {} });

    const added = addRouteArrowLayer(
      map as unknown as mapboxgl.Map,
      "route-source",
      () => fakeImage,
    );

    expect(added).toBe(false);
    expect(map.addImage).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
  });

  it("repose la couche quand seule l'image a survécu au rechargement", () => {
    const map = fakeMap({ image: {} });

    const added = addRouteArrowLayer(
      map as unknown as mapboxgl.Map,
      "route-source",
      () => fakeImage,
    );

    expect(added).toBe(true);
    expect(map.addImage).not.toHaveBeenCalled();
    expect(map.addLayer).toHaveBeenCalledTimes(1);
  });
});
