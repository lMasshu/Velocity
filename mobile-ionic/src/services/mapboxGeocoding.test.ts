import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isDiscoveryMapboxPlace,
  isDiscoveryOsmPlace,
  searchNearbyPointsOfInterest,
  searchPointsOfInterest,
} from "./mapboxGeocoding";

describe("mapboxGeocoding service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should return empty array for query with less than 2 characters", async () => {
    const results = await searchPointsOfInterest("a");
    expect(results).toEqual([]);
  });

  it("should query Open-Meteo Geocoding in priority even when Mapbox token is present", async () => {
    const mockOpenMeteo = {
      results: [
        {
          id: 2988507,
          name: "Paris",
          latitude: 48.85341,
          longitude: 2.3488,
          elevation: 42,
          country: "France",
          admin1: "Île-de-France",
        },
      ],
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockOpenMeteo,
    } as Response);
    globalThis.fetch = fetchMock;

    const results = await searchPointsOfInterest("Paris", "fake-token");

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("om-2988507");
    expect(results[0].name).toBe("Paris");
    expect(results[0].placeName).toBe("Paris, Île-de-France, France");
    expect(results[0].coordinates).toEqual([2.3488, 48.85341]);
    expect(results[0].category).toContain("42m alt.");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("geocoding-api.open-meteo.com"),
    );
  });

  it("should fall back to Mapbox Geocoding when Open-Meteo returns no results", async () => {
    const mockMapbox = {
      features: [
        {
          id: "poi.123",
          text: "Café de Paris",
          place_name: "Café de Paris, 75001 Paris",
          center: [2.34, 48.86],
          place_type: ["poi"],
        },
      ],
    };

    const fetchMock = vi
      .fn()
      // Premier appel : Open-Meteo (aucun résultat)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ results: [] }),
      } as Response)
      // Deuxième appel : Mapbox (résultats spécifiques)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => mockMapbox,
      } as Response);
    globalThis.fetch = fetchMock;

    const results = await searchPointsOfInterest("Café de Paris", "fake-token");

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("poi.123");
    expect(results[0].name).toBe("Café de Paris");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain(
      "geocoding-api.open-meteo.com",
    );
    expect(fetchMock.mock.calls[1][0]).toContain("api.mapbox.com");
  });

  it("cherche les lieux proches dans la zone du joueur, sans recherche mondiale", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        {
          place_id: 7,
          name: "Lavoir",
          display_name: "Lavoir, Amiens",
          lon: "2.3",
          lat: "49.9",
          class: "amenity",
          type: "lavoir",
        },
        {
          place_id: 8,
          name: "Le Lavoir",
          display_name: "Le Lavoir, Amiens",
          lon: "2.31",
          lat: "49.9",
          class: "amenity",
          type: "restaurant",
        },
      ],
    } as Response);
    globalThis.fetch = fetchMock;

    const results = await searchNearbyPointsOfInterest(
      "lavoir",
      [2.3, 49.89],
      2,
    );

    // Le restaurant « Le Lavoir » est écarté : seul le vrai lavoir compte.
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      name: "Lavoir",
      coordinates: [2.3, 49.9],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("nominatim.openstreetmap.org");
    expect(fetchMock.mock.calls[0][0]).toContain("bounded=1");
  });

  it("borne la recherche Mapbox autour du joueur", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        features: [
          {
            id: "poi.1",
            text: "Parc",
            place_name: "Parc",
            center: [2.3, 49.9],
            properties: { category: "park, recreation", maki: "park" },
          },
          {
            id: "poi.2",
            text: "Café du Parc",
            place_name: "Café du Parc",
            center: [2.31, 49.9],
            properties: { category: "cafe, coffee, food", maki: "cafe" },
          },
          {
            id: "poi.3",
            text: "Parking du Parc",
            place_name: "Parking du Parc",
            center: [2.32, 49.9],
            properties: { category: "parking", maki: "parking" },
          },
        ],
      }),
    } as Response);
    globalThis.fetch = fetchMock;

    const results = await searchNearbyPointsOfInterest(
      "parc",
      [2.3, 49.89],
      2,
      "jeton",
    );

    expect(results.map((poi) => poi.id)).toEqual(["poi.1"]);
    expect(fetchMock.mock.calls[0][0]).toContain("api.mapbox.com");
    expect(fetchMock.mock.calls[0][0]).toContain("&bbox=");
  });

  it("ne garde que la nature et le patrimoine", () => {
    expect(isDiscoveryOsmPlace("natural", "spring")).toBe(true);
    expect(isDiscoveryOsmPlace("historic", "wayside_cross")).toBe(true);
    expect(isDiscoveryOsmPlace("shop", "bakery")).toBe(false);
    expect(isDiscoveryOsmPlace("amenity", "restaurant")).toBe(false);
    expect(isDiscoveryOsmPlace(undefined, undefined)).toBe(false);
    expect(isDiscoveryMapboxPlace("historic site, historic", "monument")).toBe(
      true,
    );
    expect(isDiscoveryMapboxPlace("hotel, lodging", "lodging")).toBe(false);
  });

  it("returns no place when all network queries fail, without inventing one", async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network down"));

    const results = await searchPointsOfInterest("Louvre");

    expect(results).toEqual([]);
  });
});
