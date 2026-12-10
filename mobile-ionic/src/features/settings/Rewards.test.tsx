import { act, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RewardDto } from "../../services/apiClient";
import { REWARDS_CHANGED_EVENT } from "../../services/profileBanners";
import Rewards from "./Rewards";

const mocks = vi.hoisted(() => ({ getRewards: vi.fn() }));

vi.mock("@ionic/react", () => {
  const Box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    IonBackButton: () => <button type="button">Retour</button>,
    IonButtons: Box,
    IonContent: Box,
    IonHeader: Box,
    IonIcon: () => null,
    IonTitle: Box,
    IonToolbar: Box,
  };
});
vi.mock("../../services/apiClient", () => ({
  apiClient: {
    getRewards: mocks.getRewards,
    resolveUrl: (url: string) => url,
  },
}));
vi.mock("../../auth/authContext", () => ({
  useAuth: () => ({ player: { username: "alice", avatarUrl: null } }),
}));

const reward = (overrides: Partial<RewardDto>): RewardDto => ({
  id: "frame-level-5",
  slot: "frame",
  name: "Cadre niveau 5",
  description: "Atteindre le niveau 5.",
  rarity: "common",
  unlocked: true,
  progress: 5,
  target: 5,
  ...overrides,
});

const renderRewards = () =>
  render(
    <MemoryRouter>
      <Rewards />
    </MemoryRouter>,
  );

const card = (name: string) => within(screen.getByText(name).closest("li")!);

describe("Rewards", () => {
  beforeEach(() => vi.clearAllMocks());

  it("montre l'état de chaque cadre sans bouton pour l'équiper", async () => {
    mocks.getRewards.mockResolvedValue({
      rewards: [
        reward({}),
        reward({ id: "frame-level-10", name: "Cadre niveau 10" }),
        reward({
          id: "frame-objectives-15",
          name: "Cadre 15 objectifs communs",
          description: "Contribuer à 15 objectifs communs atteints.",
          rarity: "legendary",
          unlocked: false,
          progress: 1234,
          target: 1500,
        }),
      ],
      equipped: { frame: "frame-level-5", banner: null },
    });
    renderRewards();

    expect(await screen.findByText("2 sur 3")).toBeInTheDocument();
    expect(card("Cadre niveau 5").getByText("Équipé")).toBeInTheDocument();
    expect(
      card("Cadre niveau 10").getByRole("link", {
        name: "Équiper dans Apparence",
      }),
    ).toHaveAttribute("href", "/parametres/apparence");

    const locked = card("Cadre 15 objectifs communs");
    expect(locked.getByText("Légendaire")).toBeInTheDocument();
    expect(
      locked.getByText("Contribuer à 15 objectifs communs atteints."),
    ).toBeInTheDocument();
    expect(locked.getByText(/Verrouillé/)).toHaveTextContent(
      /1\s234 sur 1\s500/,
    );
    expect(
      locked.getByRole("progressbar", {
        name: "Progression de Cadre 15 objectifs communs",
      }),
    ).toHaveAttribute("value", "1234");
    expect(locked.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("regroupe les bannières dans leur section, image d'événement comprise", async () => {
    mocks.getRewards.mockResolvedValue({
      rewards: [
        reward({}),
        reward({
          id: "banner-france",
          slot: "banner",
          name: "Bannière France",
          description: "Contribuer à un objectif national atteint.",
          rarity: "rare",
          unlocked: false,
          progress: 0,
          target: 1,
        }),
        reward({
          id: "banner-event-7d4a",
          slot: "banner",
          name: "Bannière Marathon",
          rarity: "epic",
          progress: 1,
          target: 1,
          imageUrl: "/api/raids/7d4a/image?v=1",
        }),
      ],
      equipped: { frame: null, banner: "banner-event-7d4a" },
    });
    const { container } = renderRewards();

    const banners = within(
      (
        await screen.findByRole("heading", { name: "Bannières de profil" })
      ).closest("section")!,
    );
    expect(banners.getByText("1 sur 2")).toBeInTheDocument();
    expect(banners.queryByText("Cadre niveau 5")).toBeNull();
    expect(card("Bannière Marathon").getByText("Équipé")).toBeInTheDocument();
    expect(card("Bannière France").getByText(/Verrouillé/)).toBeInTheDocument();
    expect(container.querySelector(".rewards-banner img")).toHaveAttribute(
      "src",
      "/api/raids/7d4a/image?v=1",
    );
  });

  it("se relit après un changement fait dans Apparence, et garde sa liste si la relecture échoue", async () => {
    const equipped = (frame: string | null) => ({
      rewards: [
        reward({}),
        reward({ id: "frame-level-10", name: "Cadre niveau 10" }),
      ],
      equipped: { frame, banner: null },
    });
    mocks.getRewards
      .mockResolvedValueOnce(equipped("frame-level-5"))
      .mockResolvedValueOnce(equipped("frame-level-10"))
      .mockRejectedValueOnce(new Error("Hors ligne"));
    renderRewards();
    await screen.findByText("2 sur 2");
    expect(card("Cadre niveau 5").getByText("Équipé")).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event(REWARDS_CHANGED_EVENT));
    });
    expect(
      await card("Cadre niveau 10").findByText("Équipé"),
    ).toBeInTheDocument();
    expect(card("Cadre niveau 5").queryByText("Équipé")).toBeNull();

    act(() => {
      window.dispatchEvent(new Event(REWARDS_CHANGED_EVENT));
    });
    await waitFor(() => expect(mocks.getRewards).toHaveBeenCalledTimes(3));
    expect(card("Cadre niveau 10").getByText("Équipé")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("montre les palettes régionales, équipée selon la palette de l'appareil", async () => {
    localStorage.setItem("stride_color_palette", "region-53");
    mocks.getRewards.mockResolvedValue({
      rewards: [
        reward({
          id: "palette-region-53",
          slot: "palette",
          name: "Palette Bretagne",
          rarity: "rare",
          progress: 1,
          target: 1,
        }),
        reward({
          id: "palette-region-11",
          slot: "palette",
          name: "Palette Île-de-France",
          rarity: "rare",
          unlocked: false,
          progress: 0,
          target: 1,
        }),
      ],
      equipped: { frame: null, banner: null },
    });
    const { container } = renderRewards();

    const palettes = within(
      (
        await screen.findByRole("heading", { name: "Palettes régionales" })
      ).closest("section")!,
    );
    expect(palettes.getByText("1 sur 2")).toBeInTheDocument();
    expect(card("Palette Bretagne").getByText("Équipé")).toBeInTheDocument();
    expect(
      card("Palette Île-de-France").getByText(/Verrouillé/),
    ).toBeInTheDocument();
    expect(container.querySelector(".rewards-palette span")).toHaveStyle({
      backgroundColor: "#1f6fd6",
    });
    localStorage.clear();
  });

  it("montre les marqueurs de carte, équipé selon le choix de l'appareil", async () => {
    localStorage.setItem("stride_map_marker", "balise");
    mocks.getRewards.mockResolvedValue({
      rewards: [
        reward({
          id: "marker-regions-2",
          slot: "marker",
          name: "Marqueur Balise",
          rarity: "rare",
          progress: 2,
          target: 2,
        }),
        reward({
          id: "marker-regions-5",
          slot: "marker",
          name: "Marqueur Comète",
          rarity: "epic",
          unlocked: false,
          progress: 2,
          target: 5,
        }),
        reward({
          id: "marker-regions-8",
          slot: "marker",
          name: "Marqueur Futur",
          rarity: "epic",
          progress: 8,
          target: 8,
        }),
      ],
      equipped: { frame: null, banner: null },
    });
    const { container } = renderRewards();

    const markers = within(
      (
        await screen.findByRole("heading", { name: "Marqueurs de carte" })
      ).closest("section")!,
    );
    expect(markers.getByText("1 sur 2")).toBeInTheDocument();
    expect(card("Marqueur Balise").getByText("Équipé")).toBeInTheDocument();
    expect(card("Marqueur Comète").getByText(/Verrouillé/)).toBeInTheDocument();
    expect(screen.queryByText("Marqueur Futur")).toBeNull();
    expect(container.querySelectorAll(".rewards-marker img")).toHaveLength(4);
    localStorage.clear();
  });

  it("affiche une erreur si les récompenses ne se chargent pas", async () => {
    mocks.getRewards.mockRejectedValue(new Error("Hors ligne"));
    renderRewards();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Les récompenses sont indisponibles pour le moment.",
    );
  });
});
