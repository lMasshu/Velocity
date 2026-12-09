import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRewardCollection } from "../hooks/useRewardCollection";
import type { RewardCollectionDto, RewardDto } from "../services/apiClient";
import { REWARDS_CHANGED_EVENT } from "../services/profileBanners";
import RewardPicker, { type RewardPickerTexts } from "./RewardPicker";

const mocks = vi.hoisted(() => ({
  getRewards: vi.fn(),
  equipRewards: vi.fn(),
  refreshPlayer: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock("../services/apiClient", () => ({
  apiClient: {
    getRewards: mocks.getRewards,
    equipRewards: mocks.equipRewards,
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

const reward = (
  id: string,
  slot: RewardDto["slot"],
  name: string,
  unlocked: boolean,
): RewardDto => ({
  id,
  slot,
  name,
  description: "Condition",
  rarity: "common",
  unlocked,
  progress: unlocked ? 1 : 0,
  target: 1,
});

const collection = (
  frame: string | null,
  banner: string | null = null,
): RewardCollectionDto => ({
  rewards: [
    reward("frame-level-5", "frame", "Cadre niveau 5", true),
    reward("frame-level-10", "frame", "Cadre niveau 10", false),
    reward("banner-france", "banner", "Bannière France", true),
  ],
  equipped: { frame, banner },
});

const texts = (title: string): RewardPickerTexts => ({
  title,
  noneName: "Aucun",
  noneDescription: "Sans récompense",
  loading: "Chargement…",
  error: "Indisponible.",
  empty: "Rien de débloqué pour l’instant.",
});

/** Comme Paramètres › Apparence : un seul chargement pour les deux choix. */
function Appearance() {
  const { load, saving, equip } = useRewardCollection();
  return (
    <>
      <RewardPicker
        slot="frame"
        load={load}
        saving={saving}
        onChoose={(id) => void equip("frame", id)}
        texts={texts("Cadre d’avatar")}
        renderPreview={() => null}
      />
      <RewardPicker
        slot="banner"
        load={load}
        saving={saving}
        onChoose={(id) => void equip("banner", id)}
        texts={texts("Bannière de profil")}
        renderPreview={() => null}
      />
    </>
  );
}

const renderAppearance = () =>
  render(
    <MemoryRouter>
      <Appearance />
    </MemoryRouter>,
  );

const picker = (name: string) =>
  within(screen.getByRole("radiogroup", { name }));

describe("RewardPicker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refreshPlayer.mockResolvedValue(undefined);
  });

  it("ne propose que les récompenses débloquées de son emplacement, plus « Aucun »", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    renderAppearance();

    await screen.findAllByRole("radio");
    expect(
      picker("Cadre d’avatar")
        .getAllByRole("radio")
        .map((radio) => radio.textContent),
    ).toEqual([
      expect.stringContaining("Aucun"),
      expect.stringContaining("Cadre niveau 5"),
    ]);
    expect(
      picker("Bannière de profil")
        .getAllByRole("radio")
        .map((radio) => radio.textContent),
    ).toEqual([
      expect.stringContaining("Aucun"),
      expect.stringContaining("Bannière France"),
    ]);
    expect(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(mocks.getRewards).toHaveBeenCalledTimes(1);
    expect(
      screen.getAllByRole("link", { name: "Voir toutes les récompenses" })[0],
    ).toHaveAttribute("href", "/profil/recompenses");
  });

  it("équipe un cadre, rafraîchit le joueur connecté et prévient le profil", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    mocks.equipRewards.mockResolvedValue({
      frame: "frame-level-5",
      banner: null,
    });
    const changed = vi.fn();
    window.addEventListener(REWARDS_CHANGED_EVENT, changed);
    renderAppearance();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cadre niveau 5/ }),
    );

    await waitFor(() => expect(mocks.refreshPlayer).toHaveBeenCalledTimes(1));
    expect(mocks.equipRewards).toHaveBeenCalledWith({ frame: "frame-level-5" });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("radio", { name: /Cadre niveau 5/ }),
    ).toHaveAttribute("aria-checked", "true");
    window.removeEventListener(REWARDS_CHANGED_EVENT, changed);
  });

  it("équipe une bannière sans rafraîchir le joueur", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    mocks.equipRewards.mockResolvedValue({
      frame: null,
      banner: "banner-france",
    });
    renderAppearance();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Bannière France/ }),
    );

    await waitFor(() =>
      expect(mocks.equipRewards).toHaveBeenCalledWith({
        banner: "banner-france",
      }),
    );
    expect(
      screen.getByRole("radio", { name: /Bannière France/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(mocks.refreshPlayer).not.toHaveBeenCalled();
  });

  it("revient au choix précédent et prévient si l'API refuse", async () => {
    mocks.getRewards.mockResolvedValue(collection("frame-level-5"));
    mocks.equipRewards.mockRejectedValue(new Error("Récompense verrouillée."));
    renderAppearance();

    await screen.findAllByRole("radio");
    fireEvent.click(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    );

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

  it("envoie après la réponse les choix faits pendant un envoi : le dernier geste l'emporte", async () => {
    mocks.getRewards.mockResolvedValue(collection(null));
    let answerFirst = () => {};
    mocks.equipRewards
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answerFirst = () =>
              resolve({ frame: "frame-level-5", banner: null });
          }),
      )
      .mockResolvedValue({ frame: null, banner: "banner-france" });
    renderAppearance();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cadre niveau 5/ }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Bannière France/ }));
    fireEvent.click(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    );

    // Un seul envoi à la fois, mais chaque geste s'affiche aussitôt.
    expect(mocks.equipRewards).toHaveBeenCalledTimes(1);
    expect(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("radio", { name: /Bannière France/ }),
    ).toHaveAttribute("aria-checked", "true");

    answerFirst();
    await waitFor(() => expect(mocks.equipRewards).toHaveBeenCalledTimes(2));
    expect(mocks.equipRewards).toHaveBeenLastCalledWith({
      frame: null,
      banner: "banner-france",
    });
    await waitFor(() => expect(mocks.refreshPlayer).toHaveBeenCalledTimes(2));
    expect(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("garde le choix fait pendant un envoi refusé et l'envoie ensuite", async () => {
    mocks.getRewards.mockResolvedValue(collection("frame-level-5"));
    let refuseFirst = () => {};
    mocks.equipRewards
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            refuseFirst = () => reject(new Error("Récompense verrouillée."));
          }),
      )
      .mockResolvedValue({ frame: "frame-level-5", banner: "banner-france" });
    renderAppearance();

    await screen.findAllByRole("radio");
    fireEvent.click(
      picker("Cadre d’avatar").getByRole("radio", { name: /Aucun/ }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Bannière France/ }));
    refuseFirst();

    await waitFor(() => expect(mocks.equipRewards).toHaveBeenCalledTimes(2));
    expect(mocks.equipRewards).toHaveBeenLastCalledWith({
      banner: "banner-france",
    });
    expect(mocks.showToast).toHaveBeenCalledWith({
      message: "Impossible de changer de cadre.",
    });
    expect(
      screen.getByRole("radio", { name: /Cadre niveau 5/ }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("radio", { name: /Bannière France/ }),
    ).toHaveAttribute("aria-checked", "true");
  });

  it("n'appelle pas l'API quand la récompense choisie est déjà équipée", async () => {
    mocks.getRewards.mockResolvedValue(collection("frame-level-5"));
    renderAppearance();

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cadre niveau 5/ }),
    );

    expect(mocks.equipRewards).not.toHaveBeenCalled();
  });

  it("signale l'absence de récompense débloquée pour l'emplacement", async () => {
    mocks.getRewards.mockResolvedValue({
      rewards: [reward("frame-level-5", "frame", "Cadre niveau 5", false)],
      equipped: { frame: null, banner: null },
    });
    renderAppearance();

    expect(
      await screen.findAllByText(/Rien de débloqué pour l’instant/),
    ).toHaveLength(2);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
  });

  it("signale un catalogue indisponible", async () => {
    mocks.getRewards.mockRejectedValue(new Error("hors ligne"));
    renderAppearance();

    expect(await screen.findAllByRole("alert")).toHaveLength(2);
  });
});
