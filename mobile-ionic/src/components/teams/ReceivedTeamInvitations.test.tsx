import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import type { MyTeamDto } from "../../services/teamsDto";
import ReceivedTeamInvitations from "./ReceivedTeamInvitations";
import { deferred, memberTeam, receivedInvitation } from "./teamTestData";

function renderInvitations(active = true) {
  const onJoined = vi.fn();
  const onAlreadyInTeam = vi.fn();
  const view = render(
    <ReceivedTeamInvitations
      active={active}
      onJoined={onJoined}
      onAlreadyInTeam={onAlreadyInTeam}
    />,
  );
  const rerender = (nextActive: boolean) =>
    view.rerender(
      <ReceivedTeamInvitations
        active={nextActive}
        onJoined={onJoined}
        onAlreadyInTeam={onAlreadyInTeam}
      />,
    );
  return { onJoined, onAlreadyInTeam, rerender };
}

const ACCEPT = "Accepter l’invitation de l’équipe Les Foulées";
const DECLINE = "Refuser l’invitation de l’équipe Les Foulées";

function invitationsSection() {
  return screen.getByRole("region", { name: "Invitations reçues" });
}

describe("invitations reçues", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ne charge rien tant que l'onglet n'est pas affiché", async () => {
    const load = vi
      .spyOn(apiClient, "getReceivedTeamInvitations")
      .mockResolvedValue([]);
    const { rerender } = renderInvitations(false);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement des invitations…",
    );
    expect(load).not.toHaveBeenCalled();

    rerender(true);
    expect(
      await screen.findByText("Aucune invitation pour le moment."),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledOnce();
  });

  it("propose de réessayer après un échec de chargement", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce([receivedInvitation()]);
    renderInvitations();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Impossible de charger tes invitations.");

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(invitationsSection()).toHaveFocus();
    expect(
      await screen.findByRole("button", { name: ACCEPT }),
    ).toBeInTheDocument();
  });

  it("présente l'équipe, son sport de la semaine et l'auteur de l'invitation", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    renderInvitations();

    const list = await screen.findByRole("list", {
      name: "Invitations reçues",
    });
    expect(list).toHaveTextContent("Les Foulées");
    expect(list).toHaveTextContent("7 membres · Course cette semaine");
    expect(list).toHaveTextContent("Invitation de Léa · Il y a 5 min");
    expect(screen.getByRole("button", { name: DECLINE })).toBeInTheDocument();
  });

  it("rejoint l'équipe en acceptant", async () => {
    const team = memberTeam();
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    const accept = vi
      .spyOn(apiClient, "acceptTeamInvitation")
      .mockResolvedValue(team);
    const { onJoined } = renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: ACCEPT }));

    await waitFor(() => expect(onJoined).toHaveBeenCalledWith(team));
    expect(accept).toHaveBeenCalledWith("inv-1");
  });

  it("rend les réponses inactives pendant l'adhésion, sans perdre le focus", async () => {
    const joining = deferred<MyTeamDto>();
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
      receivedInvitation({
        id: "inv-2",
        team: {
          id: "team-2",
          name: "Les Grimpeurs",
          avatarUrl: null,
          memberCount: 3,
          sport: "bike",
        },
      }),
    ]);
    const accept = vi
      .spyOn(apiClient, "acceptTeamInvitation")
      .mockReturnValue(joining.promise);
    const decline = vi.spyOn(apiClient, "declineTeamInvitation");
    renderInvitations();

    const button = await screen.findByRole("button", { name: ACCEPT });
    button.focus();
    fireEvent.click(button);

    expect(button).toHaveTextContent("Adhésion…");
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute("aria-disabled", "true");
    const otherDecline = screen.getByRole("button", {
      name: "Refuser l’invitation de l’équipe Les Grimpeurs",
    });
    expect(otherDecline).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(otherDecline);
    expect(accept).toHaveBeenCalledOnce();
    expect(decline).not.toHaveBeenCalled();

    joining.resolve(memberTeam());
    await waitFor(() => expect(button).toHaveTextContent("Accepter"));
  });

  it("prévient l'onglet quand j'ai déjà une équipe", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    vi.spyOn(apiClient, "acceptTeamInvitation").mockRejectedValue(
      new ApiError("Tu fais déjà partie d’une équipe.", 409, "ALREADY_IN_TEAM"),
    );
    const { onAlreadyInTeam, onJoined } = renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: ACCEPT }));

    await waitFor(() =>
      expect(onAlreadyInTeam).toHaveBeenCalledWith(
        "Tu fais déjà partie d’une équipe.",
      ),
    );
    expect(onJoined).not.toHaveBeenCalled();
  });

  it("retire une invitation devenue introuvable et garde le focus dans la section", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    vi.spyOn(apiClient, "acceptTeamInvitation").mockRejectedValue(
      new ApiError("Invitation introuvable.", 404),
    );
    renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: ACCEPT }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invitation introuvable.",
    );
    expect(
      screen.queryByRole("button", { name: ACCEPT }),
    ).not.toBeInTheDocument();
    expect(invitationsSection()).toHaveFocus();
  });

  it("garde l'invitation après une panne", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    vi.spyOn(apiClient, "acceptTeamInvitation").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const { onJoined } = renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: ACCEPT }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de rejoindre l’équipe Les Foulées. Réessaie.",
    );
    expect(screen.getByRole("button", { name: ACCEPT })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
    expect(onJoined).not.toHaveBeenCalled();
  });

  it("refuse une invitation, l'annonce et place le focus sur la section", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    const decline = vi
      .spyOn(apiClient, "declineTeamInvitation")
      .mockResolvedValue();
    renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: DECLINE }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Invitation de l’équipe Les Foulées refusée.",
    );
    expect(decline).toHaveBeenCalledWith("inv-1");
    expect(
      screen.getByText("Aucune invitation pour le moment."),
    ).toBeInTheDocument();
    expect(invitationsSection()).toHaveFocus();
  });

  it("garde l'invitation si le refus échoue", async () => {
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([
      receivedInvitation(),
    ]);
    vi.spyOn(apiClient, "declineTeamInvitation").mockRejectedValue(
      new ApiError("Internal Server Error", 500),
    );
    renderInvitations();

    fireEvent.click(await screen.findByRole("button", { name: DECLINE }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de refuser l’invitation de l’équipe Les Foulées. Réessaie.",
    );
    expect(screen.getByRole("button", { name: DECLINE })).toBeInTheDocument();
  });
});
