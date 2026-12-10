import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import type { MyTeamDto } from "../../services/teamsDto";
import TeamsPanel from "./TeamsPanel";
import {
  captainTeam,
  deferred,
  memberTeam,
  receivedInvitation,
  ROUTER_FUTURE,
  teamLeaderboard,
} from "./teamTestData";

vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("./teamTestData");
  return { ...actual, ...ionOverlayMocks };
});

function renderPanel(active = true) {
  const view = render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <TeamsPanel active={active} />
    </MemoryRouter>,
  );
  return (nextActive: boolean) =>
    view.rerender(
      <MemoryRouter future={ROUTER_FUTURE}>
        <TeamsPanel active={nextActive} />
      </MemoryRouter>,
    );
}

/** Lectures des sections de Mon équipe et de l'écran sans équipe. */
function mockSectionReads() {
  vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
    teamLeaderboard(),
  );
  vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([]);
  vi.spyOn(apiClient, "getDuels").mockResolvedValue([]);
  return vi
    .spyOn(apiClient, "getReceivedTeamInvitations")
    .mockResolvedValue([]);
}

function myTeamHeading() {
  return screen.findByRole("heading", { name: "Mon équipe Les Foulées" });
}

describe("onglet Équipes", () => {
  afterEach(() => vi.restoreAllMocks());
  // Classement général des équipes (#199), affiché avec ou sans équipe.
  beforeEach(() => {
    vi.spyOn(apiClient, "getTeamRanking").mockResolvedValue({
      teams: [],
      me: null,
    });
  });

  it("ne lit mon équipe que lorsque la page est affichée", async () => {
    mockSectionReads();
    const getMyTeam = vi
      .spyOn(apiClient, "getMyTeam")
      .mockResolvedValue(captainTeam());
    const setActive = renderPanel(false);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement de ton équipe…",
    );
    expect(getMyTeam).not.toHaveBeenCalled();

    setActive(true);
    expect(await myTeamHeading()).toBeInTheDocument();
    expect(getMyTeam).toHaveBeenCalledOnce();
  });

  it("propose de réessayer quand mon équipe ne se charge pas", async () => {
    mockSectionReads();
    vi.spyOn(apiClient, "getMyTeam")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(captainTeam());
    renderPanel();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger ton équipe.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(document.activeElement).toHaveClass("sq-teams-panel");

    expect(await myTeamHeading()).toBeInTheDocument();
  });

  it("propose les invitations reçues et la création à un joueur sans équipe", async () => {
    const received = mockSectionReads();
    received.mockResolvedValue([receivedInvitation()]);
    vi.spyOn(apiClient, "getMyTeam").mockResolvedValue(null);
    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "Invitations reçues" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Créer une équipe" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", {
        name: "Accepter l’invitation de l’équipe Les Foulées",
      }),
    ).toBeInTheDocument();
  });

  it("affiche l'équipe créée et annonce la création avec le focus", async () => {
    mockSectionReads();
    vi.spyOn(apiClient, "getMyTeam").mockResolvedValue(null);
    vi.spyOn(apiClient, "createTeam").mockResolvedValue(captainTeam());
    renderPanel();

    fireEvent.change(await screen.findByLabelText("Nom de l’équipe"), {
      target: { value: "Les Foulées" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Créer l’équipe" }));

    expect(await myTeamHeading()).toBeInTheDocument();
    const notice = screen.getByText(
      "Tu as créé l’équipe Les Foulées : tu en es le capitaine.",
    );
    expect(notice).toHaveFocus();
    expect(
      screen.queryByRole("heading", { name: "Créer une équipe" }),
    ).not.toBeInTheDocument();
  });

  it("affiche l'équipe rejointe après une invitation acceptée", async () => {
    mockSectionReads().mockResolvedValue([receivedInvitation()]);
    vi.spyOn(apiClient, "getMyTeam").mockResolvedValue(null);
    vi.spyOn(apiClient, "acceptTeamInvitation").mockResolvedValue(memberTeam());
    renderPanel();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Accepter l’invitation de l’équipe Les Foulées",
      }),
    );

    expect(await myTeamHeading()).toBeInTheDocument();
    expect(
      screen.getByText("Tu as rejoint l’équipe Les Foulées."),
    ).toHaveFocus();
    expect(screen.getByText("Tu es membre")).toBeInTheDocument();
  });

  it("relit mon équipe quand j'en ai déjà une ailleurs", async () => {
    mockSectionReads();
    const getMyTeam = vi
      .spyOn(apiClient, "getMyTeam")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(memberTeam());
    vi.spyOn(apiClient, "createTeam").mockRejectedValue(
      new ApiError("Tu fais déjà partie d’une équipe.", 409, "ALREADY_IN_TEAM"),
    );
    renderPanel();

    fireEvent.change(await screen.findByLabelText("Nom de l’équipe"), {
      target: { value: "Les Foulées" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Créer l’équipe" }));

    expect(await myTeamHeading()).toBeInTheDocument();
    expect(getMyTeam).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Tu fais déjà partie d’une équipe.")).toHaveFocus();
  });

  it("revient à l'écran sans équipe après mon départ", async () => {
    const received = mockSectionReads();
    vi.spyOn(apiClient, "getMyTeam").mockResolvedValue(captainTeam());
    vi.spyOn(apiClient, "leaveTeam").mockResolvedValue();
    renderPanel();

    fireEvent.click(await screen.findByRole("tab", { name: "Membres" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitter l’équipe" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitter" }));

    expect(
      await screen.findByText("Tu as quitté l’équipe Les Foulées."),
    ).toHaveFocus();
    expect(
      screen.getByRole("heading", { name: "Créer une équipe" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(received).toHaveBeenCalledOnce());
  });

  it("relit mon équipe quand une section découvre que je l'ai quittée", async () => {
    mockSectionReads();
    vi.spyOn(apiClient, "getTeamLeaderboard").mockRejectedValue(
      new ApiError("Tu ne fais partie d’aucune équipe.", 404, "NO_TEAM"),
    );
    const getMyTeam = vi
      .spyOn(apiClient, "getMyTeam")
      .mockResolvedValueOnce(captainTeam())
      .mockResolvedValueOnce(null);
    renderPanel();

    expect(
      await screen.findByRole("heading", { name: "Créer une équipe" }),
    ).toBeInTheDocument();
    expect(getMyTeam).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText("Tu ne fais partie d’aucune équipe."),
    ).toHaveFocus();
  });

  it("garde mon équipe affichée pendant et après une relecture en échec", async () => {
    mockSectionReads();
    const reading = deferred<MyTeamDto | null>();
    const getMyTeam = vi
      .spyOn(apiClient, "getMyTeam")
      .mockResolvedValueOnce(captainTeam())
      .mockReturnValueOnce(reading.promise)
      .mockResolvedValueOnce(captainTeam({ name: "Les Rapides" }));
    const setActive = renderPanel();
    await myTeamHeading();

    // Visite d'un profil puis retour : l'équipe reste affichée pendant la relecture.
    setActive(false);
    setActive(true);
    expect(getMyTeam).toHaveBeenCalledTimes(2);
    expect(
      screen.getByRole("heading", { name: "Mon équipe Les Foulées" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Chargement de ton équipe…"),
    ).not.toBeInTheDocument();

    reading.reject(new TypeError("Failed to fetch"));
    expect(
      await screen.findByText("Impossible d’actualiser ton équipe."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Mon équipe Les Foulées" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(document.activeElement).toHaveClass("sq-teams-panel");
    expect(
      await screen.findByRole("heading", { name: "Mon équipe Les Rapides" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Impossible d’actualiser ton équipe."),
    ).not.toBeInTheDocument();
  });
});
