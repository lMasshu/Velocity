import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient } from "./apiClient";

/* Récompenses de progression (#168), d'après docs/api-reference.md. */

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const API = "http://test-api:3000";
const EVENT_BANNER = "banner-event-7d4a2f1e-9b3c-4e8a-a1d2-3c4b5a6f7e80";

const LEVEL_5 = {
  id: "frame-level-5",
  slot: "frame",
  name: "Cadre niveau 5",
  description: "Atteindre le niveau 5.",
  rarity: "common",
  unlocked: true,
  progress: 5,
  target: 5,
};

describe("ApiClient : récompenses", () => {
  let client: ApiClient;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = new ApiClient(API);
    client.setAuthToken("jwt");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lit les récompenses, bannières et palettes comprises, et écarte les emplacements inconnus", async () => {
    const event = {
      ...LEVEL_5,
      id: EVENT_BANNER,
      slot: "banner",
      imageUrl: "/api/raids/7d4a/image?v=1",
    };
    const palette = { ...LEVEL_5, id: "palette-region-53", slot: "palette" };
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        rewards: [
          LEVEL_5,
          event,
          palette,
          { ...LEVEL_5, id: "objet-inconnu", slot: "inconnu" },
          { ...LEVEL_5, id: "frame-level-10", progress: -1 },
          { ...LEVEL_5, id: "frame-level-20", rarity: "mythique" },
        ],
        equipped: { frame: "frame-level-5", banner: EVENT_BANNER },
      }),
    );

    expect(await client.getRewards()).toEqual({
      rewards: [LEVEL_5, event, palette, { ...LEVEL_5, id: "frame-level-20" }],
      equipped: { frame: "frame-level-5", banner: EVENT_BANNER },
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API}/api/rewards`);
  });

  it("lit une API antérieure, sans bannière équipée, et ignore un choix mal formé", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { rewards: [LEVEL_5], equipped: { frame: 5 } }),
    );

    expect((await client.getRewards()).equipped).toEqual({
      frame: null,
      banner: null,
    });
  });

  it("refuse une réponse sans choix équipés", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { rewards: [LEVEL_5] }));

    await expect(client.getRewards()).rejects.toThrow(
      "Réponse des récompenses invalide.",
    );
  });

  it("équipe une récompense par PUT et renvoie les choix enregistrés", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { equipped: { frame: null, banner: "banner-france" } }),
    );

    expect(await client.equipRewards({ banner: "banner-france" })).toEqual({
      frame: null,
      banner: "banner-france",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API}/api/rewards/equipped`);
    expect(init).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ banner: "banner-france" }),
    });
  });

  it("lit la bannière d'un profil public et ignore une bannière mal formée", async () => {
    const profile = {
      player: {
        id: "p2",
        username: "Camille",
        level: 3,
        experience: 2100,
        avatarUrl: null,
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      following: true,
      followsMe: true,
      followerCount: 1,
      followingCount: 1,
      activitySummary: null,
    };
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          ...profile,
          banner: {
            id: "banner-france",
            name: "Bannière France",
            imageUrl: null,
          },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { ...profile, banner: { id: 3 } }),
      );

    expect((await client.getFriendProfile("p2")).banner).toEqual({
      id: "banner-france",
      name: "Bannière France",
      imageUrl: null,
    });
    expect(await client.getFriendProfile("p2")).not.toHaveProperty("banner");
  });
});
