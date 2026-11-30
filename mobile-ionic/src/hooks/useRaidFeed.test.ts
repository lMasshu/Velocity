import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../services/apiClient";
import { useRaidFeed } from "./useRaidFeed";

vi.mock("../services/apiClient", () => ({
  apiClient: {
    listRaids: vi.fn(),
    watchRaids: vi.fn(),
  },
}));

vi.mock("../services/workoutOutbox", () => ({
  RAID_RECEIPT: "stride:raid-receipt",
}));

const listRaids = vi.mocked(apiClient.listRaids);
const watchRaids = vi.mocked(apiClient.watchRaids);

describe("useRaidFeed", () => {
  afterEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("ne sollicite pas le serveur quand l’écran n’est pas actif", () => {
    renderHook(() => useRaidFeed("player", false, false));

    expect(listRaids).not.toHaveBeenCalled();
    expect(watchRaids).not.toHaveBeenCalled();
  });

  it("s’arrête en quittant l’écran et reprend au retour", async () => {
    listRaids.mockResolvedValue([]);
    watchRaids.mockResolvedValue(undefined);
    const { rerender } = renderHook(
      ({ enabled }) => useRaidFeed("player", false, enabled),
      { initialProps: { enabled: false } },
    );

    expect(listRaids).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(listRaids).toHaveBeenCalled());
    expect(watchRaids).toHaveBeenCalledTimes(1);
    const signal = watchRaids.mock.calls[0][0];

    rerender({ enabled: false });
    expect(signal.aborted).toBe(true);
  });

  it("réutilise les polygones de raid en cache au remontage", async () => {
    listRaids.mockResolvedValue([]);
    watchRaids.mockResolvedValue(undefined);
    localStorage.setItem(
      "stride:raid-feed:player:map",
      JSON.stringify({
        playerId: "player",
        active: [
          {
            id: "boss",
            name: "Boss",
            status: "active",
            currentHealth: 1,
            maxHealth: 2,
            personalDamage: 0,
            expiresAt: null,
            zone: { type: "Polygon", coordinates: [] },
          },
        ],
        recent: [],
      }),
    );

    renderHook(() => useRaidFeed("player"));

    await waitFor(() => expect(listRaids).toHaveBeenCalled());
    expect(listRaids).toHaveBeenCalledWith("active", false);
  });
});
