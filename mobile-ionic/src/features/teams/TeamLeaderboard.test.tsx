import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import type { TeamLeaderboardDto } from "../../services/teamsDto";
import TeamLeaderboard from "./TeamLeaderboard";
import {
  ALEX,
  deferred,
  LEA,
  ROUTER_FUTURE,
  teamLeaderboard,
} from "./teamTestData";

function renderLeaderboard(active = true, refreshKey = 0) {
  const onTeamChanged = vi.fn();
  const view = render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <TeamLeaderboard
        active={active}
        refreshKey={refreshKey}
        onTeamChanged={onTeamChanged}
      />
    </MemoryRouter>,
  );
  const rerender = (nextActive: boolean, nextKey: number) =>
    view.rerender(
      <MemoryRouter future={ROUTER_FUTURE}>
        <TeamLeaderboard
          active={nextActive}
          refreshKey={nextKey}
          onTeamChanged={onTeamChanged}
        />
      </MemoryRouter>,
    );
  return { onTeamChanged, rerender };
}

function leaderboardSection() {
  return screen.getByRole("region", { name: "Classement hebdomadaire" });
}

function ranking() {
  return screen.getByRole("list", { name: "Classement de la semaine" });
}

describe("classement hebdomadaire de l'équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ne charge rien tant que l'onglet n'est pas affiché", async () => {
    const load = vi
      .spyOn(apiClient, "getTeamLeaderboard")
      .mockResolvedValue(teamLeaderboard());
    const { rerender } = renderLeaderboard(false);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement du classement…",
    );
    expect(load).not.toHaveBeenCalled();

    rerender(true, 0);
    expect(
      await screen.findByRole("list", { name: "Classement de la semaine" }),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledOnce();
  });

  it("explique la période, en heure locale, et la métrique du sport de la semaine", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
      teamLeaderboard(),
    );
    renderLeaderboard();

    expect(
      screen.getByRole("heading", { name: "Classement hebdomadaire" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Distance des sorties de course de cette semaine",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Du lundi 30 novembre à 01:00 au lundi 7 décembre à 01:00 (heure locale).",
      ),
    ).toBeInTheDocument();
  });

  it("classe les membres par distance, avec leur rang, leur distance et leurs sorties", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
      teamLeaderboard(),
    );
    renderLeaderboard();

    await screen.findByRole("list", { name: "Classement de la semaine" });
    const rows = within(ranking()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/^Rang 1(?! ex aequo)/);
    expect(rows[0]).toHaveTextContent(/Léa.*12,5 km\s*3 sorties$/);
    expect(rows[1]).toHaveTextContent(/^Rang 2/);
    expect(rows[1]).toHaveTextContent(
      /Alex\s*\(toi\)\s*Capitaine\s*8,0 km\s*1 sortie$/,
    );
    expect(rows[1]).toHaveClass("is-me");
    expect(
      screen.getByRole("link", { name: "Voir le profil de Léa" }),
    ).toHaveAttribute("href", "/amis/lea?retour=equipe");
  });

  it("partage le rang à distance égale", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
      teamLeaderboard({
        entries: [
          {
            rank: 1,
            isMe: false,
            player: LEA,
            role: "member",
            distanceMeters: 5_000,
            activityCount: 1,
          },
          {
            rank: 1,
            isMe: true,
            player: ALEX,
            role: "captain",
            distanceMeters: 5_000,
            activityCount: 2,
          },
        ],
        unranked: [],
      }),
    );
    renderLeaderboard();

    await screen.findByRole("list", { name: "Classement de la semaine" });
    const rows = within(ranking()).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/^Rang 1 ex aequo/);
    expect(rows[1]).toHaveTextContent(/^Rang 1 ex aequo/);
  });

  it("montre les comptes privés sans rang ni distance", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
      teamLeaderboard(),
    );
    renderLeaderboard();

    const unranked = await screen.findByRole("list", {
      name: "Distances privées",
    });
    expect(within(unranked).getAllByRole("listitem")).toHaveLength(1);
    expect(unranked).toHaveTextContent(/Noé.*Distance privée/);
    expect(unranked).not.toHaveTextContent(/km/);
    expect(
      screen.getByText(
        "Ces comptes privés ne montrent leur distance qu’à leurs amis réciproques : ils ne sont pas classés.",
      ),
    ).toBeInTheDocument();
  });

  it.each<[string, Partial<TeamLeaderboardDto>, string]>([
    [
      "sans membre à classer",
      { entries: [], unranked: [] },
      "Aucun membre à classer pour le moment.",
    ],
    [
      "seul dans l'équipe",
      {
        entries: [
          {
            rank: 1,
            isMe: true,
            player: ALEX,
            role: "captain",
            distanceMeters: 3_000,
            activityCount: 1,
          },
        ],
        unranked: [],
      },
      "Tu es seul dans le classement pour le moment.",
    ],
    [
      "sans sortie cette semaine",
      {
        sport: "bike",
        entries: [
          {
            rank: 1,
            isMe: true,
            player: ALEX,
            role: "captain",
            distanceMeters: 0,
            activityCount: 0,
          },
          {
            rank: 1,
            isMe: false,
            player: LEA,
            role: "member",
            distanceMeters: 0,
            activityCount: 0,
          },
        ],
      },
      "Aucune sortie de vélo comptée cette semaine pour le moment.",
    ],
  ])("affiche un état vide %s", async (_case, overrides, message) => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
      teamLeaderboard(overrides),
    );
    renderLeaderboard();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("propose de réessayer après un échec de chargement", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(teamLeaderboard());
    renderLeaderboard();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le classement hebdomadaire.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(leaderboardSection()).toHaveFocus();

    expect(
      await screen.findByRole("list", { name: "Classement de la semaine" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("se relit quand la composition change, en gardant le classement affiché", async () => {
    const reading = deferred<TeamLeaderboardDto>();
    const load = vi
      .spyOn(apiClient, "getTeamLeaderboard")
      .mockResolvedValueOnce(teamLeaderboard())
      .mockReturnValueOnce(reading.promise);
    const { rerender } = renderLeaderboard(true, 0);
    await screen.findByRole("list", { name: "Classement de la semaine" });

    rerender(true, 1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(ranking()).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    reading.resolve(teamLeaderboard({ unranked: [] }));
    await waitFor(() =>
      expect(
        screen.queryByRole("list", { name: "Distances privées" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("garde le classement affiché quand une relecture échoue", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard")
      .mockResolvedValueOnce(teamLeaderboard())
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(teamLeaderboard());
    const { rerender } = renderLeaderboard(true, 0);
    await screen.findByRole("list", { name: "Classement de la semaine" });

    rerender(true, 1);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible d’actualiser le classement.",
    );
    expect(ranking()).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(leaderboardSection()).toHaveFocus();
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("prévient l'onglet quand je ne fais plus partie de l'équipe", async () => {
    vi.spyOn(apiClient, "getTeamLeaderboard").mockRejectedValue(
      new ApiError("Tu ne fais partie d’aucune équipe.", 404, "NO_TEAM"),
    );
    const { onTeamChanged } = renderLeaderboard();

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Tu ne fais partie d’aucune équipe.",
      ),
    );
    expect(onTeamChanged).toHaveBeenCalledOnce();
  });
});
