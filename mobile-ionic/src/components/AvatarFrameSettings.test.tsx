import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RewardCollectionDto, RewardDto } from "../services/apiClient";
import AvatarFrameSettings from "./AvatarFrameSettings";

const mocks = vi.hoisted(() => ({
  getRewards: vi.fn(),
  equipFrame: vi.fn(),
  refreshPlayer: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock("../services/apiClient", () => ({
  apiClient: {
    getRewards: mocks.getRewards,
    equipFrame: mocks.equipFrame,
    resolveUrl: (url: string) => url,
  },
}));
vi.mock("../auth/authContext", () => ({
  useAuth: () => ({
    player: { username: "alice", avatarUrl: null },
    refreshPlayer: mocks.refreshPlayer,
  }),
}));
vi.mock("../hooks/useToasts", () => ({
  useToasts: () => ({ showToast: mocks.showToast }),
}));

const frame = (id: string, name: string, unlocked: boolean): RewardDto => ({
  id,
  slot: "frame",
  name,
  description: "Condition",
  rarity: "common",
  unlocked,
  progress: unlocked ? 5 : 2,
  target: 5,
});

const collection = (equipped: string | null): RewardCollectionDto => ({
  rewards: [
    frame("frame-level-5", "Cadre niveau 5", true),
    frame("frame-level-10", "Cadre niveau 10", false),
  ],
  equipped: { frame: equipped },
});

const renderSettings = () =>
  render(
    <MemoryRouter>
      <AvatarFrameSettings />
    </MemoryRouter>,
  );

describe("AvatarFrameSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refreshPlayer.mockResolvedValue(undefined);
  });

  it("ne propose que les cadres débloqués, plus « Aucun »", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    renderSettings();

    const radios = await screen.findAllByRole("radio");
    expect(radios.map((radio) => radio.textContent)).toEqual([
      expect.stringContaining("Aucun"),
      expect.stringContaining("Cadre niveau 5"),
    ]);
    expect(screen.getByRole("radio", { name: /Aucun/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(
      screen.getByRole("link", { name: "Voir toutes les récompenses" }),
    ).toHaveAttribute("href", "/profil/recompenses");
  });

  it("équipe un cadre puis rafraîchit le joueur connecté", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    mocks.equipFrame.mockResolvedValue({
      equipped: { frame: "frame-level-5" },
    });
    renderSettings();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cadre niveau 5/ }),
    );

    await waitFor(() => expect(mocks.refreshPlayer).toHaveBeenCalledTimes(1));
    expect(mocks.equipFrame).toHaveBeenCalledWith("frame-level-5");
    expect(
      screen.getByRole("radio", { name: /Cadre niveau 5/ }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("revient au cadre précédent et prévient si l'API refuse", async () => {
    mocks.getRewards.mockResolvedValue(collection("frame-level-5"));
    mocks.equipFrame.mockRejectedValue(new Error("Récompense verrouillée."));
    renderSettings();

    fireEvent.click(await screen.findByRole("radio", { name: /Aucun/ }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith({
        message: "Impossible de changer de cadre.",
      }),
    );
    expect(
      screen.getByRole("radio", { name: /Cadre niveau 5/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(mocks.refreshPlayer).not.toHaveBeenCalled();
  });

  it("n'appelle pas l'API quand le cadre choisi est déjà équipé", async () => {
    mocks.getRewards.mockResolvedValue(collection("frame-level-5"));
    renderSettings();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cadre niveau 5/ }),
    );

    expect(mocks.equipFrame).not.toHaveBeenCalled();
  });

  it("signale l'absence de cadre débloqué", async () => {
    mocks.getRewards.mockResolvedValue({
      rewards: [frame("frame-level-5", "Cadre niveau 5", false)],
      equipped: { frame: null },
    });
    renderSettings();

    expect(
      await screen.findByText(/Aucun cadre débloqué pour l’instant/),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
  });

  it("affiche une erreur si les récompenses ne se chargent pas", async () => {
    mocks.getRewards.mockRejectedValue(new Error("Hors ligne"));
    renderSettings();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Les cadres sont indisponibles pour le moment.",
    );
  });
});
