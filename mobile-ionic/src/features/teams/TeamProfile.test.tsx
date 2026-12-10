import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import type { TeamProfileDto } from "../../services/teamsDto";
import { withAuth } from "../../test/authTestUtils";
import TeamProfile from "./TeamProfile";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

const TEAM_ID = "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b";
const TEAM: TeamProfileDto = {
  id: TEAM_ID,
  name: "Club des Rapides",
  avatarUrl: null,
  createdAt: new Date(2026, 10, 2, 12).toISOString(),
  memberCount: 7,
  sport: "bike",
  points: 240,
  rank: 3,
  hasOpenDuel: false,
};

function renderAt(
  state: unknown = { returnTo: "/amis?onglet=equipes&section=duels" },
) {
  return render(
    withAuth(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[{ pathname: `/equipes/${TEAM_ID}`, state }]}
      >
        <Routes>
          <Route path="/equipes/:teamId" element={<TeamProfile />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

afterEach(() => {
  push.mockClear();
  vi.restoreAllMocks();
});

describe("profil d'équipe", () => {
  it("affiche uniquement l'identité, l'effectif et le sport", async () => {
    vi.spyOn(apiClient, "getTeamProfile").mockResolvedValue(TEAM);
    const fetchAvatar = vi.spyOn(apiClient, "fetchTeamAvatar");
    renderAt();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Club des Rapides",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("7 membres")).toBeInTheDocument();
    expect(screen.getByText("Vélo cette semaine")).toBeInTheDocument();
    expect(screen.getByText("Équipe créée le")).toHaveTextContent(
      "Équipe créée le 2 novembre 2026",
    );
    expect(
      screen.queryByRole("list", { name: /membres/i }),
    ).not.toBeInTheDocument();
    expect(fetchAvatar).not.toHaveBeenCalled();
  });

  it("revient à la section d'où la fiche a été ouverte", async () => {
    vi.spyOn(apiClient, "getTeamProfile").mockResolvedValue(TEAM);
    renderAt();
    await screen.findByRole("heading", { level: 1, name: "Club des Rapides" });

    fireEvent.click(screen.getByRole("button", { name: "Retour aux équipes" }));
    expect(push).toHaveBeenCalledExactlyOnceWith(
      "/amis?onglet=equipes&section=duels",
      "back",
      "replace",
    );
  });

  it("propose de réessayer après une panne de chargement", async () => {
    const getProfile = vi
      .spyOn(apiClient, "getTeamProfile")
      .mockRejectedValueOnce(new TypeError("Réseau indisponible"))
      .mockResolvedValueOnce(TEAM);
    renderAt();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le profil de l’équipe.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Club des Rapides",
      }),
    ).toBeInTheDocument();
    expect(getProfile).toHaveBeenCalledTimes(2);
  });

  it("traite une équipe bloquée ou supprimée comme introuvable", async () => {
    vi.spyOn(apiClient, "getTeamProfile").mockRejectedValue(
      new ApiError("Équipe introuvable.", 404),
    );
    renderAt();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Équipe introuvable.",
    );
    await waitFor(() =>
      expect(screen.queryByRole("heading", { level: 1 })).toBeNull(),
    );
  });
});
