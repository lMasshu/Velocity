import { describe, it, expect, vi, beforeEach } from "vitest";
import type mapboxgl from "mapbox-gl";
import {
  generateLoopWaypoints,
  getDifficultyFromDistance,
  computeQuestXp,
  generateRandomQuest,
  calculateBearing,
  generatePoiLoopWaypoints,
  detectRouteOverlap,
  widenWaypointsOnOverlap,
} from "./questGenerator";
import { formatMetricNumber } from "./formatMetricNumber";

/** Titre sportif d'une boucle : « Boucle de 5,2 km », sans récit. */
const LOOP_TITLE = /^Boucle de \d+(,\d)? km$/;

describe("questGenerator service", () => {
  const PARIS_COORDS: [number, number] = [2.3522, 48.8566];

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("generateLoopWaypoints", () => {
    it("should generate a loop starting and ending at the exact same location", () => {
      const waypoints = generateLoopWaypoints(PARIS_COORDS, 4);

      expect(waypoints.length).toBeGreaterThanOrEqual(4);
      expect(waypoints[0]).toEqual(PARIS_COORDS);
      expect(waypoints[waypoints.length - 1]).toEqual(PARIS_COORDS);
    });

    it("should generate distinct intermediate waypoints with valid coordinates", () => {
      const waypoints = generateLoopWaypoints(PARIS_COORDS, 5);

      for (let i = 1; i < waypoints.length - 1; i++) {
        expect(waypoints[i][0]).toBeTypeOf("number");
        expect(waypoints[i][1]).toBeTypeOf("number");
        expect(Number.isFinite(waypoints[i][0])).toBe(true);
        expect(Number.isFinite(waypoints[i][1])).toBe(true);
      }
    });
  });

  describe("getDifficultyFromDistance", () => {
    it("should classify difficulty based on distance correctly", () => {
      expect(getDifficultyFromDistance(1.8)).toBe("easy");
      expect(getDifficultyFromDistance(4.2)).toBe("medium");
      expect(getDifficultyFromDistance(7.5)).toBe("hard");
      expect(getDifficultyFromDistance(12)).toBe("epic");
    });
  });

  describe("computeQuestXp", () => {
    it("should reward more XP for loops, higher distance, and elevation gain", () => {
      const xpEasy = computeQuestXp(2, 10, "linear");
      const xpLoopWithElev = computeQuestXp(5, 80, "loop");

      expect(xpLoopWithElev).toBeGreaterThan(xpEasy);
      expect(xpEasy).toBeGreaterThanOrEqual(80);
    });
  });

  describe("generateRandomQuest", () => {
    it("prépare le défi de distance sans appeler le routage", async () => {
      const fetch = vi.fn();
      globalThis.fetch = fetch;
      const quest = await generateRandomQuest({
        userLocation: PARIS_COORDS,
        preferredType: "distance",
        targetDistanceKm: 3,
      });
      expect(quest.title).toBe("Distance libre");
      expect(quest.targetDistanceMeters).toBe(3000);
      expect(quest.route.coordinates).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("should generate a valid quest object even in offline fallback mode", async () => {
      // Mock fetch to simulate offline fallback
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));

      const quest = await generateRandomQuest({
        userLocation: PARIS_COORDS,
        preferredType: "loop",
        targetDistanceKm: 3,
      });

      expect(quest.id).toBeDefined();
      expect(quest.title).toMatch(LOOP_TITLE);
      expect(quest.title).toBe(
        `Boucle de ${formatMetricNumber(quest.route.distanceKm, { maximumFractionDigits: 1 })} km`,
      );
      expect(quest.description).toBeTruthy();
      expect(quest.type).toBe("loop");
      expect(quest.origin).toEqual(PARIS_COORDS);
      expect(quest.waypoints.length).toBeGreaterThan(2);
      expect(quest.route).toBeDefined();
      expect(quest.xpReward).toBeGreaterThan(50);
    });

    it("does not invent a destination when no point of interest is available", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));
      const progress = vi.fn();

      await expect(
        generateRandomQuest({
          userLocation: PARIS_COORDS,
          preferredType: "poi",
          targetDistanceKm: 2,
          onProgress: progress,
        }),
      ).rejects.toThrow("Aucun point d’intérêt trouvé à proximité.");
      expect(progress.mock.calls).toEqual([["finding-target"]]);
    });

    it("should extract rural POIs (bois, mairie, église) directly from mapbox features", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));

      const mockMap = {
        queryRenderedFeatures: vi.fn().mockReturnValue([
          {
            properties: { name: "Bois du Quesnoy", class: "wood" },
            geometry: { type: "Point", coordinates: [2.36, 48.86] },
            layer: { id: "natural-point-label" },
          },
          {
            properties: { name: "Mairie de Cuignières" },
            geometry: { type: "Point", coordinates: [2.355, 48.858] },
            layer: { id: "poi-label" },
          },
          {
            properties: { name: "Église Saint-Martin" },
            geometry: { type: "Point", coordinates: [2.358, 48.857] },
            layer: { id: "poi-label" },
          },
        ]),
      } as unknown as mapboxgl.Map;

      const quest = await generateRandomQuest({
        userLocation: PARIS_COORDS,
        preferredType: "poi",
        targetDistanceKm: 2,
        mapInstance: mockMap,
      });

      expect(quest.type).toBe("poi");
      expect(
        [
          "Bois du Quesnoy",
          "Mairie de Cuignières",
          "Église Saint-Martin",
        ].includes(quest.targetPoiName || ""),
      ).toBe(true);
      expect(quest.title).toMatch(
        /Cap sur : (Bois du Quesnoy|Mairie de Cuignières|Église Saint-Martin)/,
      );
    });

    it("should generate a discovery POI loop quest when map contains local landmarks", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));

      const mockMap = {
        queryRenderedFeatures: vi.fn().mockReturnValue([
          {
            properties: { name: "Bois de Serperon", class: "wood" },
            geometry: { type: "Point", coordinates: [2.365, 48.865] },
            layer: { id: "natural-point-label" },
          },
        ]),
      } as unknown as mapboxgl.Map;

      const quest = await generateRandomQuest({
        userLocation: PARIS_COORDS,
        preferredType: "loop",
        targetDistanceKm: 3,
        mapInstance: mockMap,
      });

      expect(quest.type).toBe("loop");
      expect(quest.origin).toEqual(PARIS_COORDS);
      expect(quest.destination).toEqual(PARIS_COORDS);
      expect(quest.waypoints.length).toBeGreaterThanOrEqual(4);
      expect(quest.waypoints[0]).toEqual(PARIS_COORDS);
      expect(quest.waypoints[quest.waypoints.length - 1]).toEqual(PARIS_COORDS);
    });

    it("ne cite un lieu dans le titre d'une boucle que si le tracé y passe", async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));
      const mockMap = {
        queryRenderedFeatures: vi.fn().mockReturnValue([
          {
            properties: { name: "Bois de Serperon", class: "wood" },
            geometry: { type: "Point", coordinates: [2.365, 48.865] },
            layer: { id: "natural-point-label" },
          },
        ]),
      } as unknown as mapboxgl.Map;
      const options = {
        userLocation: PARIS_COORDS,
        preferredType: "loop",
        targetDistanceKm: 3,
        mapInstance: mockMap,
      } as const;

      // Au-delà de 0,4, la boucle passe par le lieu repéré sur la carte.
      const random = vi.spyOn(Math, "random").mockReturnValue(0.9);
      const throughPoi = await generateRandomQuest(options);
      expect(throughPoi.waypoints[1]).toEqual([2.365, 48.865]);
      expect(throughPoi.title).toMatch(
        /^Boucle de \d+(,\d)? km via Bois de Serperon$/,
      );

      random.mockReturnValue(0.1);
      const plainLoop = await generateRandomQuest(options);
      expect(plainLoop.title).toMatch(LOOP_TITLE);
    });
  });

  describe("calculateBearing and generatePoiLoopWaypoints", () => {
    it("should calculate bearings accurately", () => {
      const north = calculateBearing([2.0, 48.0], [2.0, 49.0]);
      expect(north).toBeCloseTo(0, 0);

      const east = calculateBearing([2.0, 48.0], [3.0, 48.0]);
      expect(east).toBeCloseTo(90, 0);
    });

    it("should generate a POI discovery loop with non-overlapping return waypoint", () => {
      const poiCoords: [number, number] = [2.36, 48.86];
      const waypoints = generatePoiLoopWaypoints(PARIS_COORDS, poiCoords, 3);

      expect(waypoints.length).toBe(4);
      expect(waypoints[0]).toEqual(PARIS_COORDS);
      expect(waypoints[1]).toEqual(poiCoords);
      expect(waypoints[3]).toEqual(PARIS_COORDS);
      // Le waypoint de retour (index 2) ne doit être ni le centre ni le POI
      expect(waypoints[2]).not.toEqual(PARIS_COORDS);
      expect(waypoints[2]).not.toEqual(poiCoords);
    });
  });

  describe("detectRouteOverlap and widenWaypointsOnOverlap", () => {
    it("should detect significant overlap on pure out-and-back tracks", () => {
      // Tracé aller-retour pur sur la même ligne droite
      const outAndBackTrack: [number, number][] = [
        [2.35, 48.85],
        [2.352, 48.85],
        [2.354, 48.85],
        [2.356, 48.85],
        [2.358, 48.85],
        [2.36, 48.85], // demi-tour
        [2.358, 48.85],
        [2.356, 48.85],
        [2.354, 48.85],
        [2.352, 48.85],
        [2.35, 48.85],
      ];

      const analysis = detectRouteOverlap(outAndBackTrack);
      expect(analysis.hasSignificantOverlap).toBe(true);
      expect(analysis.overlapRatio).toBeGreaterThan(0.3);
    });

    it("should report zero significant overlap on circular wide loops", () => {
      // Boucle circulaire propre à 8 sommets distincts
      const cleanCircleTrack: [number, number][] = [
        [2.35, 48.85],
        [2.355, 48.852],
        [2.36, 48.856],
        [2.358, 48.862],
        [2.35, 48.865],
        [2.342, 48.862],
        [2.34, 48.856],
        [2.345, 48.852],
        [2.35, 48.85],
      ];

      const analysis = detectRouteOverlap(cleanCircleTrack);
      expect(analysis.hasSignificantOverlap).toBe(false);
      expect(analysis.overlapRatio).toBe(0);
    });

    it("should widen intermediate waypoints laterally when shift is applied", () => {
      const initialWaypoints = generateLoopWaypoints(PARIS_COORDS, 3);
      const widened = widenWaypointsOnOverlap(
        initialWaypoints,
        PARIS_COORDS,
        1.4,
      );

      expect(widened.length).toBe(initialWaypoints.length);
      expect(widened[0]).toEqual(PARIS_COORDS);
      expect(widened[widened.length - 1]).toEqual(PARIS_COORDS);

      // Les points intermédiaires doivent être décalés
      for (let i = 1; i < widened.length - 1; i++) {
        expect(widened[i]).not.toEqual(initialWaypoints[i]);
      }
    });
  });
});
