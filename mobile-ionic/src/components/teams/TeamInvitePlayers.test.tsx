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
import type { SentTeamInvitationDto } from "../../services/teamsDto";
import TeamInvitePlayers, { INVITE_SEARCH_LIMIT } from "./TeamInvitePlayers";
import {
  captainTeam,
  deferred,
  LEA,
  MAX,
  ROUTER_FUTURE,
  SAM,
  searchedPlayer,
  sentInvitation,
} from "./teamTestData";

const CANCEL_MAX = "Annuler l’invitation envoyée à Max";

function renderInvite(active = true) {
  const onTeamChanged = vi.fn();
  const view = render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <TeamInvitePlayers
        team={captainTeam()}
        active={active}
        onTeamChanged={onTeamChanged}
      />
    </MemoryRouter>,
  );
  const rerender = (nextActive: boolean) =>
    view.rerender(
      <MemoryRouter future={ROUTER_FUTURE}>
        <TeamInvitePlayers
          team={captainTeam()}
          active={nextActive}
          onTeamChanged={onTeamChanged}
        />
      </MemoryRouter>,
    );
  return { onTeamChanged, rerender };
}

/** Onglet affiché, sans invitation envoyée : attend la fin du chargement. */
async function renderLoaded() {
  vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([]);
  const rendered = renderInvite();
  await screen.findByText("Aucune invitation en attente.");
  return rendered;
}

function search(query: string) {
  fireEvent.change(screen.getByLabelText("Rechercher un joueur à inviter"), {
    target: { value: query },
  });
}

function sentSection() {
  return screen.getByRole("region", { name: "Invitations envoyées" });
}

/** Recherche « Sa » qui trouve Sam, puis attend sa proposition. */
async function findSam() {
  vi.spyOn(apiClient, "searchPlayers").mockResolvedValue([searchedPlayer(SAM)]);
  search("Sa");
  return screen.findByRole("button", { name: "Inviter Sam" });
}

describe("invitations envoyées par le capitaine", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ne charge rien tant que l'onglet n'est pas affiché", async () => {
    const load = vi
      .spyOn(apiClient, "getSentTeamInvitations")
      .mockResolvedValue([]);
    const { rerender } = renderInvite(false);

    expect(within(sentSection()).getByRole("status")).toHaveTextContent(
      "Chargement des invitations envoyées…",
    );
    expect(load).not.toHaveBeenCalled();

    rerender(true);
    expect(
      await screen.findByText("Aucune invitation en attente."),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledOnce();
  });

  it("liste les invitations en attente avec leur ancienneté", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    renderInvite();

    const list = await screen.findByRole("list", {
      name: "Invitations en attente",
    });
    expect(list).toHaveTextContent(/Max.*Envoyée · Il y a 5 min/);
    expect(
      within(list).getByRole("link", { name: "Voir le profil de Max" }),
    ).toHaveAttribute("href", "/amis/max?retour=equipe");
  });

  it("propose de réessayer après un échec de chargement", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce([]);
    renderInvite();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger les invitations envoyées.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(sentSection()).toHaveFocus();
    expect(
      await screen.findByText("Aucune invitation en attente."),
    ).toBeInTheDocument();
  });

  it("annule une invitation, l'annonce et place le focus sur la liste", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    const cancel = vi
      .spyOn(apiClient, "cancelTeamInvitation")
      .mockResolvedValue();
    renderInvite();

    fireEvent.click(await screen.findByRole("button", { name: CANCEL_MAX }));

    expect(await within(sentSection()).findByRole("status")).toHaveTextContent(
      "Invitation envoyée à Max annulée.",
    );
    expect(cancel).toHaveBeenCalledWith("inv-max");
    expect(
      screen.getByText("Aucune invitation en attente."),
    ).toBeInTheDocument();
    expect(sentSection()).toHaveFocus();
  });

  it("retire une invitation déjà acceptée ou refusée", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    vi.spyOn(apiClient, "cancelTeamInvitation").mockRejectedValue(
      new ApiError("Invitation introuvable.", 404),
    );
    renderInvite();

    fireEvent.click(await screen.findByRole("button", { name: CANCEL_MAX }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invitation introuvable.",
    );
    expect(
      screen.queryByRole("list", { name: "Invitations en attente" }),
    ).not.toBeInTheDocument();
    expect(sentSection()).toHaveFocus();
  });

  it("garde l'invitation si l'annulation échoue", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    vi.spyOn(apiClient, "cancelTeamInvitation").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    renderInvite();

    fireEvent.click(await screen.findByRole("button", { name: CANCEL_MAX }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible d’annuler l’invitation envoyée à Max. Réessaie.",
    );
    expect(screen.getByRole("button", { name: CANCEL_MAX })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    vi.spyOn(apiClient, "cancelTeamInvitation").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );
    const { onTeamChanged } = renderInvite();

    fireEvent.click(await screen.findByRole("button", { name: CANCEL_MAX }));

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
  });
});

describe("recherche de joueurs à inviter", () => {
  afterEach(() => vi.restoreAllMocks());

  it("cherche après une pause de frappe, une seule fois", async () => {
    await renderLoaded();
    const searchPlayers = vi
      .spyOn(apiClient, "searchPlayers")
      .mockResolvedValue([searchedPlayer(SAM)]);

    search("S");
    search("Sa");
    search(" Sam ");
    expect(screen.getByRole("status")).toHaveTextContent("Recherche…");
    expect(searchPlayers).not.toHaveBeenCalled();

    const results = await screen.findByRole("list", {
      name: "Joueurs trouvés",
    });
    expect(searchPlayers).toHaveBeenCalledOnce();
    expect(searchPlayers).toHaveBeenCalledWith("Sam", INVITE_SEARCH_LIMIT);
    expect(results).toHaveTextContent(/Sam.*Niveau 2/);
  });

  it("distingue les membres et les joueurs déjà invités", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([
      sentInvitation(MAX),
    ]);
    vi.spyOn(apiClient, "searchPlayers").mockResolvedValue([
      searchedPlayer(LEA),
      searchedPlayer(MAX),
      searchedPlayer(SAM),
    ]);
    renderInvite();
    await screen.findByRole("list", { name: "Invitations en attente" });

    search("a");
    const results = await screen.findByRole("list", {
      name: "Joueurs trouvés",
    });
    const rows = within(results).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/Léa.*Déjà membre/);
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(
      within(rows[1]).getByRole("button", { name: "Invitation envoyée à Max" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(rows[2]).getByRole("button", { name: "Inviter Sam" }),
    ).toHaveAttribute("aria-disabled", "false");
  });

  it("annonce une recherche sans résultat, puis une recherche impossible", async () => {
    await renderLoaded();
    vi.spyOn(apiClient, "searchPlayers")
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    search("Zz");
    expect(
      await screen.findByText("Aucun joueur ne correspond à « Zz »."),
    ).toBeInTheDocument();

    search("Zzz");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Recherche impossible pour le moment.",
    );
    expect(
      screen.queryByText(/Aucun joueur ne correspond/),
    ).not.toBeInTheDocument();
  });

  it("ne cherche pas quand l'onglet n'est pas affiché", async () => {
    vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([]);
    const searchPlayers = vi.spyOn(apiClient, "searchPlayers");
    renderInvite(false);

    search("Sam");
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(searchPlayers).not.toHaveBeenCalled();
  });

  it("invite un joueur : le même bouton garde le focus et confirme l'envoi", async () => {
    await renderLoaded();
    const invitation = sentInvitation(SAM);
    const inviting = deferred<SentTeamInvitationDto>();
    const invite = vi
      .spyOn(apiClient, "inviteToTeam")
      .mockReturnValue(inviting.promise);

    const button = await findSam();
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveTextContent("Envoi…");
    expect(button).toHaveAttribute("aria-disabled", "true");

    inviting.resolve(invitation);
    expect(
      await screen.findByText("Invitation envoyée à Sam."),
    ).toHaveAttribute("role", "status");
    expect(invite).toHaveBeenCalledWith("sam");
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleName("Invitation envoyée à Sam");
    expect(button).toHaveTextContent("Invitation envoyée");
    expect(
      within(
        screen.getByRole("list", { name: "Invitations en attente" }),
      ).getByText("Sam"),
    ).toBeInTheDocument();
  });

  it("affiche le refus de l'API pour un compte privé", async () => {
    await renderLoaded();
    vi.spyOn(apiClient, "inviteToTeam").mockRejectedValue(
      new ApiError(
        "Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.",
        403,
        "PRIVATE_ACCOUNT",
      ),
    );

    fireEvent.click(await findSam());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.",
    );
    expect(screen.getByRole("button", { name: "Inviter Sam" })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  it("affiche un texte de repli pour une panne", async () => {
    await renderLoaded();
    vi.spyOn(apiClient, "inviteToTeam").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );

    fireEvent.click(await findSam());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible d’inviter Sam. Réessaie.",
    );
  });

  it("relit les invitations envoyées quand le joueur est déjà invité", async () => {
    const load = vi
      .spyOn(apiClient, "getSentTeamInvitations")
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([sentInvitation(SAM)]);
    vi.spyOn(apiClient, "inviteToTeam").mockRejectedValue(
      new ApiError(
        "Ce joueur a déjà une invitation en attente de ton équipe.",
        409,
        "ALREADY_INVITED",
      ),
    );
    renderInvite();
    await screen.findByText("Aucune invitation en attente.");

    fireEvent.click(await findSam());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce joueur a déjà une invitation en attente de ton équipe.",
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByRole("button", { name: "Invitation envoyée à Sam" }),
    ).toBeInTheDocument();
  });

  it("fait relire l'équipe quand le joueur l'a déjà rejointe", async () => {
    const { onTeamChanged } = await renderLoaded();
    vi.spyOn(apiClient, "inviteToTeam").mockRejectedValue(
      new ApiError(
        "Ce joueur fait déjà partie de ton équipe.",
        409,
        "ALREADY_MEMBER",
      ),
    );

    fireEvent.click(await findSam());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce joueur fait déjà partie de ton équipe.",
    );
    expect(onTeamChanged).toHaveBeenCalledWith();
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    const { onTeamChanged } = await renderLoaded();
    vi.spyOn(apiClient, "inviteToTeam").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );

    fireEvent.click(await findSam());

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
