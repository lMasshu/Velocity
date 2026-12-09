import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RewardDto } from "../services/apiClient";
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
vi.mock("../services/apiClient", () => ({
  apiClient: {
    getRewards: mocks.getRewards,
    resolveUrl: (url: string) => url,
  },
}));
vi.mock("../auth/authContext", () => ({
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
      equipped: { frame: "frame-level-5" },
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
    expect(locked.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("affiche une erreur si les récompenses ne se chargent pas", async () => {
    mocks.getRewards.mockRejectedValue(new Error("Hors ligne"));
    renderRewards();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Les récompenses sont indisponibles pour le moment.",
    );
  });
});
