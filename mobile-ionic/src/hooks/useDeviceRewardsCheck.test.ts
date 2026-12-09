import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RewardDto } from "../services/apiClient";
import { useDeviceRewardsCheck } from "./useDeviceRewardsCheck";

const mocks = vi.hoisted(() => ({ getRewards: vi.fn() }));

vi.mock("../services/apiClient", () => ({
  apiClient: { getRewards: mocks.getRewards },
}));

const palette = (code: string, unlocked: boolean): RewardDto => ({
  id: `palette-region-${code}`,
  slot: "palette",
  name: "Palette",
  description: "Condition",
  rarity: "rare",
  unlocked,
  progress: unlocked ? 1 : 0,
  target: 1,
});

const marker = (target: number, unlocked: boolean): RewardDto => ({
  id: `marker-regions-${target}`,
  slot: "marker",
  name: "Marqueur",
  description: "Condition",
  rarity: "rare",
  unlocked,
  progress: unlocked ? target : 1,
  target,
});

const savedPalette = () => localStorage.getItem("stride_color_palette");

describe("useDeviceRewardsCheck", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("garde une palette régionale que le compte a débloquée", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    mocks.getRewards.mockResolvedValue({
      rewards: [palette("53", true)],
      equipped: { frame: null, banner: null },
    });

    renderHook(() => useDeviceRewardsCheck("alice"));

    await waitFor(() => expect(mocks.getRewards).toHaveBeenCalledTimes(1));
    expect(savedPalette()).toBe("region-53");
  });

  it("revient à Lime Frost quand le compte connecté ne l'a pas débloquée", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    mocks.getRewards.mockResolvedValue({
      rewards: [palette("53", false), palette("11", true)],
      equipped: { frame: null, banner: null },
    });

    renderHook(() => useDeviceRewardsCheck("bob"));

    await waitFor(() => expect(savedPalette()).toBe("lime-frost"));
  });

  it("garde la palette choisie pendant la lecture", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    let respond: (value: unknown) => void = () => undefined;
    mocks.getRewards.mockReturnValue(
      new Promise((resolve) => {
        respond = resolve;
      }),
    );

    renderHook(() => useDeviceRewardsCheck("bob"));
    localStorage.setItem("stride_color_palette", "region-11");
    await act(async () => {
      respond({
        rewards: [palette("53", false), palette("11", true)],
        equipped: { frame: null, banner: null },
      });
    });

    expect(savedPalette()).toBe("region-11");
  });

  it("ignore la réponse du compte précédent après un changement de compte", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    let respondToAlice: (value: unknown) => void = () => undefined;
    mocks.getRewards
      .mockReturnValueOnce(
        new Promise((resolve) => {
          respondToAlice = resolve;
        }),
      )
      .mockResolvedValueOnce({
        rewards: [palette("53", true)],
        equipped: { frame: null, banner: null },
      });

    const { rerender } = renderHook(
      ({ playerId }) => useDeviceRewardsCheck(playerId),
      { initialProps: { playerId: "alice" } },
    );
    rerender({ playerId: "bob" });
    await waitFor(() => expect(mocks.getRewards).toHaveBeenCalledTimes(2));
    await act(async () => {
      respondToAlice({
        rewards: [palette("53", false)],
        equipped: { frame: null, banner: null },
      });
    });

    expect(mocks.getRewards.mock.calls[0][0].aborted).toBe(true);
    expect(savedPalette()).toBe("region-53");
  });

  it("vérifie la palette et le marqueur en une lecture, et ne retire que ce qui n'est pas débloqué", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    localStorage.setItem("stride_map_marker", "comete");
    mocks.getRewards.mockResolvedValue({
      rewards: [palette("53", true), marker(5, false)],
      equipped: { frame: null, banner: null },
    });

    renderHook(() => useDeviceRewardsCheck("bob"));

    await waitFor(() =>
      expect(localStorage.getItem("stride_map_marker")).toBe("default"),
    );
    expect(mocks.getRewards).toHaveBeenCalledTimes(1);
    expect(savedPalette()).toBe("region-53");
  });

  it("garde un marqueur débloqué, et ne lit rien pour le marqueur par défaut", async () => {
    localStorage.setItem("stride_map_marker", "balise");
    mocks.getRewards.mockResolvedValue({
      rewards: [marker(2, true)],
      equipped: { frame: null, banner: null },
    });
    renderHook(() => useDeviceRewardsCheck("alice"));
    await waitFor(() => expect(mocks.getRewards).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("stride_map_marker")).toBe("balise");

    localStorage.setItem("stride_map_marker", "default");
    renderHook(() => useDeviceRewardsCheck("bob"));
    expect(mocks.getRewards).toHaveBeenCalledTimes(1);
  });

  it("garde le choix hors ligne et ne vérifie ni palette de base ni joueur absent", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    mocks.getRewards.mockRejectedValue(new Error("Hors ligne"));
    renderHook(() => useDeviceRewardsCheck("alice"));
    await waitFor(() => expect(mocks.getRewards).toHaveBeenCalledTimes(1));
    expect(savedPalette()).toBe("region-53");

    renderHook(() => useDeviceRewardsCheck(undefined));
    localStorage.setItem("stride_color_palette", "violet-bloom");
    renderHook(() => useDeviceRewardsCheck("alice"));
    expect(mocks.getRewards).toHaveBeenCalledTimes(1);
  });
});
