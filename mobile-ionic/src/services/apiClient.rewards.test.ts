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

  it("lit les récompenses et écarte les emplacements inconnus", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        rewards: [
          LEVEL_5,
          { ...LEVEL_5, id: "banner-france", slot: "banner" },
          { ...LEVEL_5, id: "frame-level-10", progress: -1 },
          { ...LEVEL_5, id: "frame-level-20", rarity: "mythique" },
        ],
        equipped: { frame: "frame-level-5" },
      }),
    );

    expect(await client.getRewards()).toEqual({
      rewards: [LEVEL_5, { ...LEVEL_5, id: "frame-level-20" }],
      equipped: { frame: "frame-level-5" },
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${API}/api/rewards`);
  });

  it("refuse une réponse sans cadre équipé valide", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { rewards: [LEVEL_5], equipped: { frame: 5 } }),
    );

    await expect(client.getRewards()).rejects.toThrow(
      "Réponse des récompenses invalide.",
    );
  });

  it("équipe un cadre par PUT et renvoie le choix enregistré", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { equipped: { frame: null } }),
    );

    expect(await client.equipFrame(null)).toEqual({ frame: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API}/api/rewards/equipped`);
    expect(init).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ frame: null }),
    });
  });
});
