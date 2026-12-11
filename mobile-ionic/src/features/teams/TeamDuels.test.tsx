import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../../services/apiClient";
import type { MyTeamDto } from "../../services/teamsDto";
import TeamDuels from "./TeamDuels";
import {
  activeDuel,
  cancelledDuel,
  closedDuel,
  DAY_MS,
  fromNow,
  listed,
  MINUTE_MS,
  preparingDuel,
  proposedDuel,
  RIVAL_TEAM,
  syncingDuel,
} from "./duels/duelTestData";
import { captainTeam, memberTeam, ROUTER_FUTURE } from "./teamTestData";

vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("./teamTestData");
  return { ...actual, ...ionOverlayMocks };
});

function renderDuels(team: MyTeamDto, active = true) {
  const onTeamChanged = vi.fn();
  const tree = (isActive: boolean) => (
    <MemoryRouter future={ROUTER_FUTURE}>
      <TeamDuels
        team={team}
        myRole={team.myRole}
        active={isActive}
        onTeamChanged={onTeamChanged}
      />
    </MemoryRouter>
  );
  const view = render(tree(active));
  const setActive = (next: boolean) => view.rerender(tree(next));
  return { onTeamChanged, setActive };
}

function duelsSection() {
  return screen.getByRole("region", { name: "Duels" });
}

function card(list: HTMLElement, opponent: string) {
  const found = within(list)
    .getAllByRole("listitem")
    .find((item) => item.textContent?.includes(`Contre ${opponent}`));
  if (!found) throw new Error(`Carte du duel contre ${opponent} absente`);
  return found;
}

describe("duels de l'équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ne lit les duels que lorsque l'onglet est affiché", async () => {
    const getDuels = vi.spyOn(apiClient, "getDuels").mockResolvedValue([]);
    const { setActive } = renderDuels(memberTeam(), false);

    expect(duelsSection()).toHaveTextContent(
      "Les Foulées face à une autre équipe, sur la distance cumulée",
    );
    expect(getDuels).not.toHaveBeenCalled();

    setActive(true);

    expect(
      await screen.findByText("Aucun duel pour le moment."),
    ).toBeInTheDocument();
    expect(getDuels).toHaveBeenCalledOnce();
  });

  it("laisse le capitaine seul proposer un duel", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([]);
    renderDuels(memberTeam());

    expect(
      await screen.findByText(
        "Ton capitaine peut défier une autre équipe : la distance cumulée des participants désignera l’équipe gagnante.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Proposer un duel" }),
    ).not.toBeInTheDocument();
  });

  it("bloque une nouvelle proposition tant que mon équipe a un duel ouvert (#199)", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([listed(activeDuel())]);
    renderDuels(captainTeam());

    const hint = await screen.findByText(
      "Ton équipe a déjà un duel en cours : tu pourras en proposer un autre une fois celui-ci terminé.",
    );
    const toggle = screen.getByRole("button", { name: "Proposer un duel" });
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(toggle).toHaveAccessibleDescription(hint.textContent ?? "");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("heading", { name: "Proposer un duel" }),
    ).not.toBeInTheDocument();
  });

  it("ignore le duel ouvert d'une ancienne équipe pour proposer un duel", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([listed(activeDuel())]);
    renderDuels(captainTeam({ id: "team-9" }));

    await screen.findByRole("list", { name: "En cours et à venir" });
    expect(
      screen.getByRole("button", { name: "Proposer un duel" }),
    ).not.toHaveAttribute("aria-disabled", "true");
  });

  it("liste les duels en cours et à venir, puis les terminés", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([
      listed(
        proposedDuel({ id: "duel-proposed", myTeam: { side: "challenged" } }),
      ),
      listed(
        activeDuel({
          id: "duel-active",
          opponent: { id: "team-3", name: "Les Gazelles" },
        }),
      ),
      listed(
        closedDuel({
          id: "duel-closed",
          winnerTeamId: null,
          myTeam: {
            id: "team-old",
            name: "Les Anciens",
            distanceMeters: 15_000,
          },
          opponent: {
            id: "team-4",
            name: "Les Lièvres",
            distanceMeters: 15_000,
          },
        }),
      ),
      listed(
        cancelledDuel({
          id: "duel-cancelled",
          opponent: { id: "team-5", name: "Les Tortues" },
        }),
      ),
    ]);
    renderDuels(captainTeam());

    const open = await screen.findByRole("list", {
      name: "En cours et à venir",
    });
    const finished = screen.getByRole("list", { name: "Terminés" });
    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(["En cours et à venir", "Terminés"]);
    expect(within(open).getAllByRole("listitem")).toHaveLength(2);
    expect(within(finished).getAllByRole("listitem")).toHaveLength(2);

    const proposed = card(open, "Club des Rapides");
    expect(proposed).toHaveTextContent("Proposé");
    expect(proposed).toHaveTextContent("Course · 2 contre 2");
    expect(proposed).toHaveTextContent(
      /Réponse attendue avant le .+ à \d\d:\d\d/,
    );
    expect(
      within(proposed).getByRole("button", {
        name: "Répondre au duel contre Club des Rapides",
      }),
    ).toBeInTheDocument();

    const active = card(open, "Les Gazelles");
    expect(
      within(active).getByRole("link", {
        name: "Profil de l’équipe Les Gazelles",
      }),
    ).toHaveAttribute("href", "/equipes/team-3");
    expect(active).toHaveTextContent("En cours");
    expect(active).toHaveTextContent("Les Foulées 23,8 km");
    expect(active).toHaveTextContent("Les Gazelles 19,1 km");
    expect(active).toHaveTextContent(/Fin de la compétition dans \d/);
    expect(active).toHaveTextContent("Ta contribution individuelle : 12,0 km");

    const closed = card(finished, "Les Lièvres");
    expect(closed).toHaveTextContent("Terminé");
    expect(closed).toHaveTextContent("Égalité");
    expect(closed).toHaveTextContent("Avec ton ancienne équipe Les Anciens");

    expect(card(finished, "Les Tortues")).toHaveTextContent(/Annulé le /);
    expect(
      screen.getByRole("button", { name: "Voir le duel contre Les Gazelles" }),
    ).toBeInTheDocument();
  });

  it("ouvre le détail à la place de la liste, puis y revient", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([listed(activeDuel())]);
    const getDuel = vi
      .spyOn(apiClient, "getDuel")
      .mockResolvedValue(activeDuel());
    renderDuels(captainTeam());

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Voir le duel contre Club des Rapides",
      }),
    );

    expect(
      screen.getByRole("region", { name: "Duel contre Club des Rapides" }),
    ).toHaveFocus();
    expect(
      screen.queryByRole("list", { name: "En cours et à venir" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Proposer un duel" }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("region", { name: "Score provisoire" }),
    ).toBeInTheDocument();
    expect(getDuel).toHaveBeenCalledWith("duel-1", expect.any(AbortSignal));

    fireEvent.click(screen.getByRole("button", { name: "Retour aux duels" }));

    expect(
      screen.getByRole("button", {
        name: "Voir le duel contre Club des Rapides",
      }),
    ).toHaveFocus();
  });

  it("ouvre le détail directement sur la confirmation attendue d'un participant", async () => {
    const duel = preparingDuel({
      me: { role: "member", selected: true },
      myTeam: { selectedCount: 2 },
    });
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([listed(duel)]);
    vi.spyOn(apiClient, "getDuel").mockResolvedValue(duel);
    renderDuels(memberTeam());

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Confirmer ma participation contre Club des Rapides",
      }),
    );

    expect(
      await screen.findByRole("button", {
        name: "Je confirme ma participation",
      }),
    ).toBeInTheDocument();
  });

  it("ouvre le détail directement sur la sélection quand elle est à compléter", async () => {
    const duel = preparingDuel();
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([listed(duel)]);
    vi.spyOn(apiClient, "getDuel").mockResolvedValue(duel);
    renderDuels(captainTeam());

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Compléter la sélection contre Club des Rapides",
      }),
    );

    expect(
      await screen.findByRole("group", { name: "Participants de ton équipe" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sélectionner les participants" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("déplie la carte d'un duel proposé pour y répondre, puis relit la liste", async () => {
    const proposed = proposedDuel({ myTeam: { side: "challenged" } });
    const accepted = preparingDuel({ myTeam: { side: "challenged" } });
    const getDuels = vi
      .spyOn(apiClient, "getDuels")
      .mockResolvedValueOnce([listed(proposed)])
      .mockResolvedValue([listed(accepted)]);
    vi.spyOn(apiClient, "getDuel").mockResolvedValue(proposed);
    vi.spyOn(apiClient, "answerDuel").mockResolvedValue(accepted);
    renderDuels(captainTeam());

    const toggle = await screen.findByRole("button", {
      name: "Répondre au duel contre Club des Rapides",
    });
    toggle.focus();
    fireEvent.click(toggle);
    // La carte se déplie sur place : la liste reste, le focus aussi.
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    const unfolded = card(
      screen.getByRole("list", { name: "Demandes de duels" }),
      "Club des Rapides",
    );
    expect(
      within(unfolded).getByRole("region", {
        name: "Duel contre Club des Rapides",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retour aux duels" }),
    ).not.toBeInTheDocument();

    fireEvent.click(
      await within(unfolded).findByRole("button", { name: "Accepter le duel" }),
    );
    expect(await screen.findByText(/^Duel accepté :/)).toBeInTheDocument();
    await waitFor(() => expect(getDuels).toHaveBeenCalledTimes(2));

    // Dépliée, la carte le reste pour lire l'issue, puis se replie à la demande.
    const updated = card(
      screen.getByRole("list", { name: "En cours et à venir" }),
      "Club des Rapides",
    );
    expect(updated).toHaveTextContent("En préparation");
    const fold = within(updated).getByRole("button", {
      name: "Replier contre Club des Rapides",
    });
    fold.focus();
    fireEvent.click(fold);
    const reopen = within(updated).getByRole("button", {
      name: "Compléter la sélection contre Club des Rapides",
    });
    expect(reopen).toHaveFocus();
    expect(reopen).not.toHaveAttribute("aria-expanded");
  });

  it("propose un duel, l'annonce et relit la liste", async () => {
    const proposed = proposedDuel();
    const getDuels = vi
      .spyOn(apiClient, "getDuels")
      .mockResolvedValueOnce([])
      .mockResolvedValue([listed(proposed)]);
    vi.spyOn(apiClient, "searchTeams").mockResolvedValue({
      teams: [RIVAL_TEAM],
      hasMore: false,
    });
    const propose = vi
      .spyOn(apiClient, "proposeDuel")
      .mockResolvedValue(proposed);
    renderDuels(captainTeam());

    expect(
      await screen.findByText(
        "Défie une autre équipe avec « Proposer un duel » : la distance cumulée des participants de chaque équipe désignera l’équipe gagnante.",
      ),
    ).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Proposer un duel" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      document.getElementById(toggle.getAttribute("aria-controls") ?? ""),
    ).toBeInstanceOf(HTMLFormElement);

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Rechercher l’équipe adverse" }),
      { target: { value: "Rapides" } },
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Choisir l’équipe Club des Rapides",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Proposer le duel" }));

    expect(
      await screen.findByText(
        /^Duel proposé à l’équipe Club des Rapides\. Son capitaine a jusqu’au .+ pour répondre\.$/,
      ),
    ).toBeInTheDocument();
    expect(propose).toHaveBeenCalledOnce();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Aucun duel accepté : le groupe ouvert ne contient que des demandes.
    expect(
      await screen.findByRole("list", { name: "Demandes de duels" }),
    ).toHaveTextContent("Contre Club des Rapides");
    expect(getDuels).toHaveBeenCalledTimes(2);
  });

  it("regroupe les demandes reçues sous « Demandes de duels », avec le logo de chaque équipe", async () => {
    vi.spyOn(apiClient, "getDuels").mockResolvedValue([
      listed(
        proposedDuel({
          id: "duel-lynx",
          myTeam: { side: "challenged" },
          opponent: { id: "team-lynx", name: "Les Lynx" },
        }),
      ),
      listed(
        proposedDuel({
          id: "duel-orage",
          myTeam: { side: "challenged" },
          opponent: { id: "team-orage", name: "Orage Trail" },
        }),
      ),
    ]);
    renderDuels(captainTeam());

    const requests = await screen.findByRole("list", {
      name: "Demandes de duels",
    });
    expect(
      Array.from(requests.querySelectorAll(".sq-duel-card-avatar")).map(
        (avatar) => avatar.textContent,
      ),
    ).toEqual(["L", "O"]);
    // Une demande reçue n'empêche pas de proposer un duel.
    expect(
      screen.getByRole("button", { name: "Proposer un duel" }),
    ).not.toHaveAttribute("aria-disabled", "true");
  });

  it("propose de réessayer quand les duels ne se chargent pas", async () => {
    vi.spyOn(apiClient, "getDuels")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce([]);
    renderDuels(memberTeam());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger les duels.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(duelsSection()).toHaveFocus();
    expect(
      await screen.findByText("Aucun duel pour le moment."),
    ).toBeInTheDocument();
  });

  it("relit les duels quand une échéance passe", async () => {
    const getDuels = vi
      .spyOn(apiClient, "getDuels")
      .mockResolvedValueOnce([
        listed(activeDuel({ startsAt: fromNow(-7 * DAY_MS - MINUTE_MS) })),
      ])
      .mockResolvedValue([listed(syncingDuel())]);
    renderDuels(memberTeam());

    expect(
      await screen.findByText("Synchronisation en cours"),
    ).toBeInTheDocument();
    expect(getDuels).toHaveBeenCalledTimes(2);
  });
});
