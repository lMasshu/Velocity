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
import type { MyTeamDto, TeamSportScheduleDto } from "../../services/teamsDto";
import MyTeamView from "./MyTeamView";
import {
  ALEX,
  captainTeam,
  deferred,
  localIso,
  memberTeam,
  ROUTER_FUTURE,
  teamLeaderboard,
  teamMember,
} from "./teamTestData";

vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("./teamTestData");
  return { ...actual, ...ionOverlayMocks };
});

function mockReads() {
  return {
    leaderboard: vi
      .spyOn(apiClient, "getTeamLeaderboard")
      .mockResolvedValue(teamLeaderboard()),
    sent: vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([]),
    duels: vi.spyOn(apiClient, "getDuels").mockResolvedValue([]),
    ranking: vi.spyOn(apiClient, "getTeamRanking").mockResolvedValue({
      teams: [
        {
          rank: 1,
          team: {
            id: "team-2",
            name: "Club des Rapides",
            avatarUrl: null,
            memberCount: 7,
            sport: "bike",
          },
          points: 102,
          wins: 1,
          draws: 0,
          losses: 0,
        },
      ],
      me: { rank: 2, points: 53 },
    }),
  };
}

function renderView(team: MyTeamDto, active = true) {
  const callbacks = {
    onTeamUpdated: vi.fn(),
    onTeamChanged: vi.fn(),
    onLeft: vi.fn(),
  };
  render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <MyTeamView team={team} active={active} {...callbacks} />
    </MemoryRouter>,
  );
  return callbacks;
}

function leaveButton() {
  return screen.getByRole("button", { name: /Quitter l’équipe|Départ/ });
}

/** Ouvre la confirmation du départ et renvoie la fenêtre. */
function askToLeave(team: MyTeamDto) {
  fireEvent.click(screen.getByRole("tab", { name: "Membres" }));
  fireEvent.click(leaveButton());
  return screen.getByRole("alertdialog", {
    name: `Quitter l’équipe ${team.name} ?`,
  });
}

describe("écran Mon équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ouvre le profil public de ma propre équipe", () => {
    mockReads();
    renderView(captainTeam());

    expect(
      screen.getByRole("link", {
        name: "Voir le profil de l’équipe Les Foulées",
      }),
    ).toHaveAttribute("href", "/equipes/team-1");
  });

  it.each([
    ["capitaine", captainTeam(), true],
    ["membre", memberTeam(), false],
  ] as const)(
    "réserve la modification de l’identité au capitaine (%s)",
    async (_role, team, canEdit) => {
      mockReads();
      renderView(team);
      await screen.findByRole("list", { name: "Classement de la semaine" });
      expect(
        Boolean(
          screen.queryByRole("button", {
            name: "Modifier le profil de l’équipe",
          }),
        ),
      ).toBe(canEdit);
    },
  );

  it("affiche le classement par défaut sans charger les autres sections", async () => {
    const { leaderboard, sent, duels, ranking } = mockReads();
    renderView(captainTeam({ points: 53, rank: 2 }));

    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "Mon équipe Les Foulées",
      "Classement hebdomadaire",
      "Classement des équipes",
    ]);
    const facts = screen.getAllByRole("list")[0];
    expect(facts).toHaveTextContent(
      /Tu es capitaine\s*3\u00a0membres\s*53\u00a0points d’équipe · 2e\u00a0place/,
    );
    expect(
      screen.getByRole("button", { name: "Changer le sport" }),
    ).toBeInTheDocument();

    await screen.findByRole("list", { name: "Classement de la semaine" });
    expect(leaderboard).toHaveBeenCalledOnce();
    expect(ranking).toHaveBeenCalledOnce();
    const teams = await screen.findByRole("list", {
      name: "Classement des équipes",
    });
    expect(teams).toHaveTextContent("Club des Rapides");
    expect(teams).toHaveTextContent("102\u00a0points d’équipe");
    expect(
      screen.getByText("Ton équipe : 2e\u00a0place, 53\u00a0points d’équipe."),
    ).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
    expect(duels).not.toHaveBeenCalled();
  });

  it("affiche uniquement le panneau sélectionné, aussi au clavier", async () => {
    const { sent, duels } = mockReads();
    renderView(captainTeam());
    await screen.findByRole("list", { name: "Classement de la semaine" });

    fireEvent.keyDown(screen.getByRole("tab", { name: "Classement" }), {
      key: "ArrowRight",
    });
    expect(screen.getByRole("tab", { name: "Duels" })).toHaveFocus();
    await screen.findByText("Aucun duel pour le moment.");
    expect(screen.getByRole("tabpanel", { name: "Duels" })).toBeVisible();
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(
      screen.queryByRole("heading", { name: "Membres" }),
    ).not.toBeInTheDocument();
    expect(duels).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("tab", { name: "Membres" }));
    expect(screen.getByRole("tabpanel", { name: "Membres" })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Inviter des joueurs" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Proposer un duel" }),
    ).not.toBeInTheDocument();
    expect(sent).toHaveBeenCalledOnce();
  });

  it("réserve au capitaine le sport et les invitations", async () => {
    const { sent } = mockReads();
    renderView(memberTeam());
    fireEvent.click(screen.getByRole("tab", { name: "Membres" }));

    expect(screen.getByText("Tu es membre")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Inviter des joueurs" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Changer le sport" }),
    ).not.toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
  });

  it("ne charge rien tant que l'onglet n'est pas affiché", () => {
    const { leaderboard, sent, duels } = mockReads();
    renderView(captainTeam(), false);

    expect(leaderboard).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
    expect(duels).not.toHaveBeenCalled();
  });

  it("transmet le sport programmé à l'onglet", async () => {
    mockReads();
    const saved: TeamSportScheduleDto = {
      current: "run",
      next: { sport: "bike", startsAt: localIso(2026, 11, 7, 1) },
    };
    vi.spyOn(apiClient, "scheduleTeamSport").mockResolvedValue(saved);
    const team = captainTeam();
    const { onTeamUpdated } = renderView(team);

    fireEvent.click(screen.getByRole("button", { name: "Changer le sport" }));
    fireEvent.click(screen.getByRole("radio", { name: "Vélo" }));
    fireEvent.click(screen.getByRole("button", { name: "Valider ce sport" }));

    await waitFor(() =>
      expect(onTeamUpdated).toHaveBeenCalledWith({ sport: saved }),
    );
  });

  it("relit le classement et l'équipe après le retrait d'un membre", async () => {
    const { leaderboard } = mockReads();
    vi.spyOn(apiClient, "removeTeamMember").mockResolvedValue();
    const { onTeamChanged } = renderView(captainTeam());
    await screen.findByRole("list", { name: "Classement de la semaine" });

    fireEvent.click(screen.getByRole("tab", { name: "Membres" }));
    fireEvent.click(screen.getByRole("button", { name: "Gérer Noé" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Retirer de l’équipe" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retirer" }));

    await waitFor(() => expect(onTeamChanged).toHaveBeenCalledWith());
    expect(leaderboard).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("tab", { name: "Classement" }));
    await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(2));
  });

  it("annonce au capitaine la succession avant son départ, puis quitte l'équipe", async () => {
    mockReads();
    const leave = vi.spyOn(apiClient, "leaveTeam").mockResolvedValue();
    const team = captainTeam();
    const { onLeft } = renderView(team);

    const dialog = askToLeave(team);
    expect(dialog).toHaveTextContent(
      "Ton rôle de capitaine passera au membre le plus ancien, sauf si tu le transmets avant de partir. Ta sélection dans les duels qui n’ont pas commencé sera retirée ; un duel en cours garde ta participation.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Quitter" }));

    await waitFor(() => expect(onLeft).toHaveBeenCalledOnce());
    expect(leave).toHaveBeenCalledOnce();
  });

  it("annonce la fermeture possible quand le capitaine ne voit aucun autre membre", () => {
    mockReads();
    const team = captainTeam({ members: [teamMember(ALEX, "captain", true)] });
    renderView(team);

    expect(askToLeave(team)).toHaveTextContent(
      "Si tu es le dernier membre, l’équipe sera fermée : ses invitations et ses duels en attente seront annulés. Sinon, ton rôle de capitaine passera au membre le plus ancien.",
    );
  });

  it("annonce à un membre ce qu'il perd en partant", () => {
    mockReads();
    const team = memberTeam();
    renderView(team);

    expect(askToLeave(team)).toHaveTextContent(
      "Ta sélection dans les duels qui n’ont pas commencé sera retirée ; un duel en cours garde ta participation. Pour revenir, il te faudra une nouvelle invitation.",
    );
  });

  it("reste dans l'équipe quand le départ est annulé", () => {
    mockReads();
    const leave = vi.spyOn(apiClient, "leaveTeam");
    const team = captainTeam();
    renderView(team);

    fireEvent.click(
      within(askToLeave(team)).getByRole("button", { name: "Annuler" }),
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(leave).not.toHaveBeenCalled();
  });

  it("signale le départ en cours, puis son échec", async () => {
    mockReads();
    const leaving = deferred<void>();
    vi.spyOn(apiClient, "leaveTeam").mockReturnValue(leaving.promise);
    const team = captainTeam();
    const { onLeft } = renderView(team);

    fireEvent.click(
      within(askToLeave(team)).getByRole("button", { name: "Quitter" }),
    );
    expect(leaveButton()).toHaveTextContent("Départ…");
    expect(leaveButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(leaveButton());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    leaving.reject(new TypeError("Failed to fetch"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de quitter l’équipe. Réessaie.",
    );
    expect(leaveButton()).toHaveAttribute("aria-disabled", "false");
    expect(onLeft).not.toHaveBeenCalled();
  });

  it("prévient l'onglet quand je ne fais déjà plus partie de l'équipe", async () => {
    mockReads();
    vi.spyOn(apiClient, "leaveTeam").mockRejectedValue(
      new ApiError("Tu ne fais partie d’aucune équipe.", 404, "NO_TEAM"),
    );
    const team = memberTeam();
    const { onTeamChanged, onLeft } = renderView(team);

    fireEvent.click(
      within(askToLeave(team)).getByRole("button", { name: "Quitter" }),
    );

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Tu ne fais partie d’aucune équipe.",
      ),
    );
    expect(onLeft).not.toHaveBeenCalled();
  });
});
