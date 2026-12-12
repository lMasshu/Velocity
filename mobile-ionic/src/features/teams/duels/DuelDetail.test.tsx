import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../../services/apiClient";
import type { DuelDetailDto, MyTeamDto } from "../../../services/teamsDto";
import {
  ALEX,
  captainTeam,
  deferred,
  LEA,
  memberTeam,
  ROUTER_FUTURE,
} from "../teamTestData";
import DuelDetail from "./DuelDetail";
import {
  activeDuel,
  cancelledDuel,
  closedDuel,
  DAY_MS,
  declinedDuel,
  fromNow,
  HOUR_MS,
  lineupEntry,
  MINUTE_MS,
  MY_TEAM_ID,
  MY_TEAM_NAME,
  preparingDuel,
  proposedDuel,
  RIVAL_TEAM_ID,
  RIVAL_TEAM_NAME,
  syncingDuel,
} from "./duelTestData";

vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("../teamTestData");
  return { ...actual, ...ionOverlayMocks };
});

type DuelResponse = DuelDetailDto | Error;

/** Réponses successives de `getDuel` ; la dernière sert aussi aux lectures suivantes. */
function mockGetDuel(responses: DuelResponse[]) {
  const spy = vi.spyOn(apiClient, "getDuel");
  const last = responses[responses.length - 1];
  if (last instanceof Error) spy.mockRejectedValue(last);
  else spy.mockResolvedValue(last);

  for (const response of responses.slice(0, -1)) {
    if (response instanceof Error) spy.mockRejectedValueOnce(response);
    else spy.mockResolvedValueOnce(response);
  }
  return spy;
}

function renderDetail(
  responses: DuelResponse | DuelResponse[],
  {
    team = captainTeam(),
    active = true,
  }: { team?: MyTeamDto; active?: boolean } = {},
) {
  const getDuel = mockGetDuel(
    Array.isArray(responses) ? responses : [responses],
  );
  const callbacks = {
    onBack: vi.fn(),
    onDuelChanged: vi.fn(),
    onTeamChanged: vi.fn(),
  };
  const view = render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <DuelDetail
        duelId="duel-1"
        opponentName={RIVAL_TEAM_NAME}
        team={team}
        active={active}
        now={Date.now()}
        {...callbacks}
      />
    </MemoryRouter>,
  );
  return { getDuel, unmount: view.unmount, ...callbacks };
}

function detail(opponent = RIVAL_TEAM_NAME) {
  return screen.getByRole("region", { name: `Duel contre ${opponent}` });
}

/** Ouvre l'alerte de confirmation et renvoie la fenêtre. */
function askFor(action: "Refuser le duel" | "Annuler le duel") {
  fireEvent.click(screen.getByRole("button", { name: action }));
  return screen.getByRole("alertdialog", {
    name: `${action} contre ${RIVAL_TEAM_NAME} ?`,
  });
}

/** Valeur d'une ligne des dates clés : « Réponse attendue avant le » → « lundi … ». */
function timelineValue(label: string) {
  return screen.getByText(label).nextElementSibling;
}

describe("détail d'un duel", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ne lit rien tant que l'onglet n'est pas affiché", () => {
    const { getDuel } = renderDetail(activeDuel(), { active: false });

    expect(detail()).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Chargement du duel…");
    expect(getDuel).not.toHaveBeenCalled();
  });

  it("présente au capitaine défié la proposition, son délai et ses réponses", async () => {
    renderDetail(
      proposedDuel({
        myTeam: { side: "challenged" },
        pendingUntil: fromNow(40 * HOUR_MS + 30 * MINUTE_MS),
      }),
    );

    expect(detail()).toHaveFocus();
    expect(
      await screen.findByText(
        "L’équipe Club des Rapides défie ton équipe : à toi d’accepter ou de refuser le duel.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Proposé", { selector: ".sq-duel-badge" }),
    ).toBeInTheDocument();
    expect(timelineValue("Réponse attendue avant le")).toHaveTextContent(
      /dans 1j:16h:\d{2}m$/,
    );
    expect(
      screen.getByText(
        "En acceptant, chaque équipe aura 72 h pour sélectionner et confirmer ses participants.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Annuler le duel" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Participants" }),
    ).not.toBeInTheDocument();
  });

  it("accepte le duel et annonce le délai de préparation", async () => {
    const { onDuelChanged } = renderDetail(
      proposedDuel({ myTeam: { side: "challenged" } }),
    );
    const answer = vi
      .spyOn(apiClient, "answerDuel")
      .mockResolvedValue(preparingDuel({ myTeam: { side: "challenged" } }));

    fireEvent.click(
      await screen.findByRole("button", { name: "Accepter le duel" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      /^Duel accepté : chaque équipe a jusqu’au .+ pour sélectionner et confirmer ses participants\.$/,
    );
    expect(answer).toHaveBeenCalledWith("duel-1", true);
    expect(onDuelChanged).toHaveBeenCalled();
    expect(detail()).toHaveFocus();
    expect(screen.getByText("En préparation")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sélectionner les participants" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Accepter le duel" }),
    ).not.toBeInTheDocument();
  });

  it("demande confirmation avant de refuser le duel", async () => {
    renderDetail(proposedDuel({ myTeam: { side: "challenged" } }));
    const answer = vi
      .spyOn(apiClient, "answerDuel")
      .mockResolvedValue(declinedDuel({ myTeam: { side: "challenged" } }));
    await screen.findByRole("button", { name: "Refuser le duel" });

    fireEvent.click(
      within(askFor("Refuser le duel")).getByRole("button", { name: "Retour" }),
    );
    expect(answer).not.toHaveBeenCalled();

    const dialog = askFor("Refuser le duel");
    expect(dialog).toHaveTextContent(
      "Une nouvelle proposition sera nécessaire pour affronter cette équipe.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Refuser le duel" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent("Duel refusé.");
    expect(answer).toHaveBeenCalledWith("duel-1", false);
    expect(
      screen.getByText("Ton équipe a refusé ce duel."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Refusé", { selector: ".sq-duel-badge" }),
    ).toBeInTheDocument();
  });

  it("laisse le capitaine qui défie annuler sa proposition, sans y répondre", async () => {
    renderDetail(proposedDuel());

    expect(
      await screen.findByRole("button", { name: "Annuler le duel" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Accepter le duel" }),
    ).not.toBeInTheDocument();
  });

  it("ne propose aucune action de capitaine à un membre", async () => {
    renderDetail(
      proposedDuel({ myTeam: { side: "challenged" }, me: { role: "member" } }),
      { team: memberTeam() },
    );

    expect(
      await screen.findByText(
        "L’équipe Club des Rapides défie ton équipe : ton capitaine doit accepter ou refuser le duel.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Accepter|Refuser|Annuler/ }),
    ).not.toBeInTheDocument();
  });

  it("annule un duel en préparation après confirmation", async () => {
    renderDetail(preparingDuel());
    const cancel = vi
      .spyOn(apiClient, "cancelDuel")
      .mockResolvedValue(cancelledDuel());
    await screen.findByRole("button", { name: "Annuler le duel" });

    const dialog = askFor("Annuler le duel");
    expect(dialog).toHaveTextContent(
      "Les sélections et les confirmations des deux équipes seront perdues.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Annuler le duel" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent("Duel annulé.");
    expect(cancel).toHaveBeenCalledWith("duel-1");
    expect(
      screen.getByText("Ce duel a été annulé avant son départ."),
    ).toBeInTheDocument();
    expect(detail()).toHaveFocus();
  });

  it("fait sélectionner les participants par le capitaine", async () => {
    renderDetail(preparingDuel());
    const saved = preparingDuel({
      myTeam: { selectedCount: 2 },
      me: { selected: true },
      lineup: [lineupEntry(ALEX), lineupEntry(LEA)],
    });
    const select = vi
      .spyOn(apiClient, "selectDuelParticipants")
      .mockResolvedValue(saved);

    const toggle = await screen.findByRole("button", {
      name: "Sélectionner les participants",
    });
    expect(
      screen.getByText("Aucun participant sélectionné pour le moment."),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: /^Alex/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^Léa/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la sélection" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Sélection enregistrée : 2 joueurs sur 2.",
    );
    expect(select).toHaveBeenCalledWith("duel-1", ["alex", "lea"]);
    const modify = screen.getByRole("button", {
      name: "Modifier la sélection",
    });
    expect(modify).toHaveFocus();
    expect(modify).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("list", { name: "Sélection de ton équipe" }),
    ).toHaveTextContent("Confirmation attendue");
    expect(
      screen.getByRole("list", { name: "Équipes du duel" }),
    ).toHaveTextContent("Les Foulées 0/2 confirmé");
    expect(
      screen.getByRole("button", { name: "Confirmer ma participation" }),
    ).toBeInTheDocument();
  });

  it("fait confirmer la participation sur un écran dédié, puis permet de la retirer", async () => {
    const waiting = preparingDuel({
      me: { role: "member", selected: true },
      myTeam: { selectedCount: 2 },
      lineup: [lineupEntry(LEA), lineupEntry(ALEX)],
    });
    const confirmed = preparingDuel({
      me: { role: "member", selected: true, confirmed: true },
      myTeam: { selectedCount: 2, confirmedCount: 1 },
      lineup: [lineupEntry(LEA), lineupEntry(ALEX, true)],
    });
    renderDetail(waiting, { team: memberTeam() });
    const confirm = vi
      .spyOn(apiClient, "confirmDuelParticipation")
      .mockResolvedValue(confirmed);
    const withdraw = vi
      .spyOn(apiClient, "withdrawDuelConfirmation")
      .mockResolvedValue(waiting);

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmer ma participation" }),
    );
    const confirmation = screen.getByRole("region", {
      name: "Confirmer ta participation",
    });
    expect(confirmation).toHaveFocus();
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Annuler" }),
    );
    expect(
      screen.getByRole("button", { name: "Confirmer ma participation" }),
    ).toHaveFocus();
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Confirmer ma participation" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Je confirme ma participation" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Participation confirmée. Le duel commencera quand chaque équipe comptera 2 participants confirmés.",
    );
    expect(confirm).toHaveBeenCalledWith("duel-1");
    const withdrawButton = screen.getByRole("button", {
      name: "Retirer ma confirmation",
    });
    expect(withdrawButton).toHaveFocus();
    expect(
      screen.getByRole("list", { name: "Sélection de ton équipe" }),
    ).toHaveTextContent("A confirmé");

    fireEvent.click(withdrawButton);

    expect(
      await screen.findByText("Confirmation retirée."),
    ).toBeInTheDocument();
    expect(withdraw).toHaveBeenCalledWith("duel-1");
    expect(
      screen.getByRole("button", { name: "Confirmer ma participation" }),
    ).toHaveFocus();
  });

  it("n'envoie qu'une confirmation à la fois", async () => {
    renderDetail(
      preparingDuel({
        me: { selected: true },
        myTeam: { selectedCount: 1 },
        lineup: [lineupEntry(ALEX)],
      }),
    );
    const sending = deferred<DuelDetailDto>();
    const confirm = vi
      .spyOn(apiClient, "confirmDuelParticipation")
      .mockReturnValue(sending.promise);

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmer ma participation" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Je confirme ma participation" }),
    );
    const pending = screen.getByRole("button", { name: "Confirmation…" });
    expect(pending).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(pending);
    expect(confirm).toHaveBeenCalledOnce();

    sending.resolve(
      preparingDuel({
        me: { selected: true, confirmed: true },
        myTeam: { selectedCount: 1, confirmedCount: 1 },
        lineup: [lineupEntry(ALEX, true)],
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Retirer ma confirmation" }),
    ).toBeInTheDocument();
  });

  it("annonce le départ quand ma confirmation est la dernière attendue", async () => {
    renderDetail(
      preparingDuel({
        participantCount: 1,
        me: { selected: true },
        myTeam: { selectedCount: 1 },
        opponent: { confirmedCount: 1 },
        lineup: [lineupEntry(ALEX)],
      }),
    );
    vi.spyOn(apiClient, "confirmDuelParticipation").mockResolvedValue(
      activeDuel({
        participantCount: 1,
        startsAt: fromNow(0),
        myTeam: { selectedCount: 1, confirmedCount: 1, distanceMeters: 0 },
        opponent: { confirmedCount: 1, distanceMeters: 0 },
        me: { contributionMeters: 0 },
        lineup: [lineupEntry(ALEX, true)],
      }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirmer ma participation" }),
    );
    expect(screen.getByText(/tu es le dernier attendu\.$/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Je confirme ma participation" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      /^Le duel a commencé ! Compétition jusqu’au .+\.$/,
    );
    expect(
      screen.getByText("En cours", { selector: ".sq-duel-badge" }),
    ).toBeInTheDocument();
    expect(detail()).toHaveFocus();
  });

  it("montre le score provisoire, ma contribution et les seuls participants de mon équipe", async () => {
    const { getDuel, onDuelChanged } = renderDetail(
      activeDuel({
        startsAt: fromNow(-2 * DAY_MS - 30 * MINUTE_MS),
        lineup: [lineupEntry(ALEX, true), lineupEntry(LEA, true)],
      }),
    );

    const scoreboard = await screen.findByRole("region", {
      name: "Score provisoire",
    });
    expect(
      within(scoreboard)
        .getAllByRole("term")
        .map((term) => term.textContent),
    ).toEqual(["Ton équipe Les Foulées", "Équipe adverse Club des Rapides"]);
    expect(
      within(scoreboard)
        .getAllByRole("definition")
        .map((value) => value.textContent),
    ).toEqual(["23,8 km", "19,1 km"]);
    expect(scoreboard).toHaveTextContent(
      "Ta contribution individuelle 12,0 km",
    );
    expect(timelineValue("Temps restant")).toHaveTextContent(/^4j:23h:\d{2}m$/);

    const players = screen.getByRole("list", {
      name: "Participants de ton équipe",
    });
    expect(within(players).getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByText("Les distances de l’équipe adverse restent masquées."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Annuler le duel" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Actualiser" }));
    await waitFor(() => expect(getDuel).toHaveBeenCalledTimes(2));
    expect(onDuelChanged).toHaveBeenCalled();
  });

  it("annonce la synchronisation et sa date limite", async () => {
    renderDetail(syncingDuel());

    expect(
      await screen.findByText("Synchronisation en cours"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "La compétition est finie. Une sortie faite hors ligne pendant la compétition compte encore si elle est envoyée avant la date limite.",
      ),
    ).toBeInTheDocument();
    expect(timelineValue("Date limite de synchronisation")).toHaveTextContent(
      /dans 1[12]h:\d{2}m/,
    );
  });

  it("donne le même résultat aux deux équipes", async () => {
    const mine = renderDetail(closedDuel());

    const result = await screen.findByRole("region", { name: "Résultat" });
    expect(result).toHaveTextContent("Équipe gagnante : Les Foulées");
    mine.unmount();

    renderDetail(
      closedDuel({
        myTeam: {
          id: RIVAL_TEAM_ID,
          name: RIVAL_TEAM_NAME,
          side: "challenged",
        },
        opponent: { id: MY_TEAM_ID, name: MY_TEAM_NAME },
        winnerTeamId: MY_TEAM_ID,
      }),
      { team: captainTeam({ id: RIVAL_TEAM_ID, name: RIVAL_TEAM_NAME }) },
    );

    expect(
      await screen.findByRole("region", { name: "Résultat" }),
    ).toHaveTextContent("Équipe gagnante : Les Foulées");
    expect(detail(MY_TEAM_NAME)).toBeInTheDocument();
  });

  it("annonce l'égalité au mètre près", async () => {
    renderDetail(
      closedDuel({
        winnerTeamId: null,
        myTeam: { distanceMeters: 15_000 },
        opponent: { distanceMeters: 15_000 },
      }),
    );

    const result = await screen.findByRole("region", { name: "Résultat" });
    expect(result).toHaveTextContent("Égalité");
    expect(result).toHaveTextContent(
      "Les deux équipes ont parcouru la même distance, au mètre près.",
    );
  });

  it("relit le duel quand il a changé entre-temps", async () => {
    const { getDuel, onDuelChanged } = renderDetail([
      proposedDuel({ myTeam: { side: "challenged" } }),
      cancelledDuel({ myTeam: { side: "challenged" } }),
    ]);
    vi.spyOn(apiClient, "answerDuel").mockRejectedValue(
      new ApiError(
        "Ce duel n’attend plus de réponse.",
        409,
        "DUEL_NOT_PROPOSED",
      ),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Accepter le duel" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce duel n’attend plus de réponse.",
    );
    expect(
      await screen.findByText("Annulé", { selector: ".sq-duel-badge" }),
    ).toBeInTheDocument();
    expect(getDuel).toHaveBeenCalledTimes(2);
    expect(onDuelChanged).toHaveBeenCalled();
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    const { getDuel, onTeamChanged } = renderDetail(
      proposedDuel({ myTeam: { side: "challenged" } }),
    );
    vi.spyOn(apiClient, "answerDuel").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Accepter le duel" }),
    );

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
    await waitFor(() => expect(getDuel).toHaveBeenCalledTimes(2));
  });

  it("relit l'équipe quand un joueur sélectionné n'en fait plus partie", async () => {
    const { onTeamChanged } = renderDetail(preparingDuel());
    vi.spyOn(apiClient, "selectDuelParticipants").mockRejectedValue(
      new ApiError("Joueur introuvable.", 404),
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Sélectionner les participants",
      }),
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /^Noé/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la sélection" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Joueur introuvable.",
    );
    expect(onTeamChanged).toHaveBeenCalledWith();
  });

  it("annonce un duel devenu inaccessible et relit la liste", async () => {
    const { onDuelChanged } = renderDetail(
      new ApiError("Duel introuvable.", 404),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Duel introuvable. Il n’est plus accessible depuis ton équipe.",
    );
    // La relecture de la liste part d'un effet, après l'affichage de l'alerte.
    await waitFor(() => expect(onDuelChanged).toHaveBeenCalled());
    expect(
      screen.getByRole("button", { name: "Retour aux duels" }),
    ).toBeInTheDocument();
  });

  it("propose de réessayer quand le duel ne se charge pas", async () => {
    renderDetail([new TypeError("Failed to fetch"), activeDuel()]);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le duel.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(detail()).toHaveFocus();
    expect(
      await screen.findByRole("region", { name: "Score provisoire" }),
    ).toBeInTheDocument();
  });

  it("relit le duel à son échéance", async () => {
    const expired = preparingDuel({ pendingUntil: fromNow(-MINUTE_MS) });
    const { getDuel, onDuelChanged } = renderDetail([expired, cancelledDuel()]);

    expect(
      await screen.findByText("Annulé", { selector: ".sq-duel-badge" }),
    ).toBeInTheDocument();
    expect(getDuel).toHaveBeenCalledTimes(2);
    expect(onDuelChanged).toHaveBeenCalled();
  });

  it("rappelle qu'un ancien membre ne voit plus la liste de son ancienne équipe", async () => {
    renderDetail(
      activeDuel({
        myTeam: { id: "team-old", name: "Les Anciens" },
        me: { role: null },
        lineup: null,
      }),
    );

    expect(
      await screen.findByText(
        "Tu participes avec ton ancienne équipe Les Anciens.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Tu ne fais plus partie de l’équipe Les Anciens : la liste de ses participants n’est plus affichée.",
      ),
    ).toBeInTheDocument();
  });

  it("ramène à la liste", () => {
    const { onBack } = renderDetail(activeDuel());

    fireEvent.click(screen.getByRole("button", { name: "Retour aux duels" }));

    expect(onBack).toHaveBeenCalledOnce();
  });
});
