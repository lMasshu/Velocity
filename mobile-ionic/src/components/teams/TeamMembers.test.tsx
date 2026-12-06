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
import type { MyTeamDto } from "../../services/teamsDto";
import TeamMembers from "./TeamMembers";
import {
  captainTeam,
  deferred,
  memberTeam,
  ROUTER_FUTURE,
} from "./teamTestData";

vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("./teamTestData");
  return { ...actual, ...ionOverlayMocks };
});

function renderMembers(team: MyTeamDto) {
  const onRosterChanged = vi.fn();
  const onTeamChanged = vi.fn();
  render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <TeamMembers
        team={team}
        onRosterChanged={onRosterChanged}
        onTeamChanged={onTeamChanged}
      />
    </MemoryRouter>,
  );
  return { onRosterChanged, onTeamChanged };
}

/** Ouvre le menu d'un membre, choisit une action, puis répond à la confirmation. */
function manage(username: string, action: string, answer?: string) {
  fireEvent.click(screen.getByRole("button", { name: `Gérer ${username}` }));
  const menu = screen.getByRole("menu", { name: username });
  fireEvent.click(within(menu).getByRole("button", { name: action }));
  if (answer) {
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: answer,
      }),
    );
  }
}

describe("membres d'une équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("liste les membres, capitaine en tête, avec leur rôle et un lien vers leur profil", () => {
    renderMembers(memberTeam());

    expect(
      screen.getByRole("heading", { name: "Membres" }),
    ).toBeInTheDocument();
    expect(screen.getByText("3 membres · 20 au plus")).toBeInTheDocument();

    const rows = within(
      screen.getByRole("list", { name: "Membres de l’équipe" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent(/Léa\s*Capitaine · Niveau 5$/);
    expect(rows[1]).toHaveTextContent(/Alex\s*\(toi\)\s*Membre · Niveau 8$/);
    expect(rows[2]).toHaveTextContent(/Noé\s*Membre · Niveau 3, compte privé$/);

    const lea = screen.getByRole("link", { name: "Voir le profil de Léa" });
    expect(lea).toHaveAttribute("href", "/amis/lea?retour=equipe");
    expect(lea).toHaveAccessibleDescription(/Capitaine · Niveau\s5/);
    expect(
      screen.getByRole("link", { name: "Voir le profil de Noé" }),
    ).toHaveAccessibleDescription(/compte privé/);
    expect(
      screen.queryByRole("link", { name: "Voir le profil de Alex" }),
    ).not.toBeInTheDocument();
  });

  it("réserve la gestion des membres au capitaine", () => {
    renderMembers(memberTeam());
    expect(
      screen.queryByRole("button", { name: /^Gérer/ }),
    ).not.toBeInTheDocument();
  });

  it("propose au capitaine de gérer chaque autre membre", () => {
    renderMembers(captainTeam());

    expect(
      screen.getByRole("button", { name: "Gérer Léa" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Gérer Noé" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gérer Alex" }),
    ).not.toBeInTheDocument();
  });

  it("transmet le rôle de capitaine après confirmation", async () => {
    const transfer = vi
      .spyOn(apiClient, "transferTeamCaptaincy")
      .mockResolvedValue();
    const { onRosterChanged } = renderMembers(captainTeam());

    manage("Léa", "Transmettre le rôle de capitaine");
    const dialog = screen.getByRole("alertdialog", {
      name: "Transmettre le rôle à Léa ?",
    });
    expect(dialog).toHaveTextContent(
      "Léa deviendra capitaine de l’équipe et tu en resteras membre.",
    );
    expect(transfer).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Transmettre" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Léa est maintenant capitaine.",
    );
    expect(transfer).toHaveBeenCalledWith("lea");
    expect(onRosterChanged).toHaveBeenCalledOnce();
    expect(screen.getByRole("region", { name: "Membres" })).toHaveFocus();
  });

  it("n'agit pas quand la confirmation est annulée", () => {
    const transfer = vi.spyOn(apiClient, "transferTeamCaptaincy");
    const remove = vi.spyOn(apiClient, "removeTeamMember");
    renderMembers(captainTeam());

    manage("Léa", "Transmettre le rôle de capitaine", "Annuler");
    manage("Noé", "Retirer de l’équipe", "Annuler");

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(transfer).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("retire un membre après confirmation", async () => {
    const remove = vi.spyOn(apiClient, "removeTeamMember").mockResolvedValue();
    const { onRosterChanged } = renderMembers(captainTeam());

    manage("Noé", "Retirer de l’équipe");
    expect(
      screen.getByRole("alertdialog", { name: "Retirer Noé de l’équipe ?" }),
    ).toHaveTextContent(
      "Noé perdra sa place dans les duels qui n’ont pas commencé. Un duel en cours garde sa participation.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retirer" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Noé ne fait plus partie de l’équipe.",
    );
    expect(remove).toHaveBeenCalledWith("noe");
    expect(onRosterChanged).toHaveBeenCalledOnce();
  });

  it("rend les menus inactifs pendant une action", async () => {
    const removal = deferred<void>();
    vi.spyOn(apiClient, "removeTeamMember").mockReturnValue(removal.promise);
    renderMembers(captainTeam());

    manage("Noé", "Retirer de l’équipe", "Retirer");
    const other = screen.getByRole("button", { name: "Gérer Léa" });
    expect(other).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(other);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    removal.resolve();
    await waitFor(() =>
      expect(other).toHaveAttribute("aria-disabled", "false"),
    );
  });

  it("affiche l'échec d'un retrait sans changer la liste", async () => {
    vi.spyOn(apiClient, "removeTeamMember").mockRejectedValue(
      new TypeError("Failed to fetch"),
    );
    const { onRosterChanged, onTeamChanged } = renderMembers(captainTeam());

    manage("Noé", "Retirer de l’équipe", "Retirer");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de retirer Noé. Réessaie.",
    );
    expect(onRosterChanged).not.toHaveBeenCalled();
    expect(onTeamChanged).not.toHaveBeenCalled();
  });

  it("affiche l'échec d'une transmission", async () => {
    vi.spyOn(apiClient, "transferTeamCaptaincy").mockRejectedValue(
      new ApiError("Internal Server Error", 500),
    );
    renderMembers(captainTeam());

    manage("Léa", "Transmettre le rôle de capitaine", "Transmettre");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de transmettre le rôle à Léa. Réessaie.",
    );
  });

  it("relit la liste quand le membre est déjà parti", async () => {
    vi.spyOn(apiClient, "removeTeamMember").mockRejectedValue(
      new ApiError("Joueur introuvable.", 404),
    );
    const { onRosterChanged } = renderMembers(captainTeam());

    manage("Noé", "Retirer de l’équipe", "Retirer");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Joueur introuvable.",
    );
    expect(onRosterChanged).toHaveBeenCalledOnce();
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    vi.spyOn(apiClient, "transferTeamCaptaincy").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );
    const { onTeamChanged } = renderMembers(captainTeam());

    manage("Léa", "Transmettre le rôle de capitaine", "Transmettre");

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
