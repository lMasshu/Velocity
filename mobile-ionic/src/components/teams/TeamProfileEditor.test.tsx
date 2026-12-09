import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { IonModal } from "@ionic/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../services/apiClient";
import { captainTeam } from "./teamTestData";
import TeamProfileEditor from "./TeamProfileEditor";

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  ...(await import("./teamTestData")).ionOverlayMocks,
  IonModal: ({
    isOpen,
    children,
    "aria-label": label,
  }: ComponentProps<typeof IonModal>) =>
    isOpen ? (
      <div role="dialog" aria-label={label}>
        {children}
      </div>
    ) : null,
}));

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

function open(team = captainTeam()) {
  const callbacks = { onTeamUpdated: vi.fn(), onTeamChanged: vi.fn() };
  const tree = (active: boolean) => (
    <TeamProfileEditor team={team} active={active} {...callbacks} />
  );
  const view = render(tree(true));
  fireEvent.click(
    screen.getByRole("button", { name: "Modifier le profil de l’équipe" }),
  );
  return { ...callbacks, leavePage: () => view.rerender(tree(false)) };
}

describe("édition du profil d’équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ouvre l’édition dans une fenêtre dédiée depuis le bouton du profil", () => {
    open();
    expect(
      screen.getByRole("dialog", { name: "Modifier le profil de l’équipe" }),
    ).toContainElement(
      screen.getByRole("textbox", { name: "Nom de l’équipe" }),
    );
  });

  it("ferme la fenêtre quand la page d’équipe n’est plus affichée", () => {
    const { leavePage } = open();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    leavePage();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("laisse ajouter une photo pendant le délai du nom", () => {
    open({ ...captainTeam(), nameEditableAt: tomorrow() });
    expect(
      screen.getByRole("textbox", { name: "Nom de l’équipe" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ajouter une photo" }),
    ).toBeEnabled();
    expect(screen.getByText(/Nom modifiable à partir du/)).toBeVisible();
  });

  it("affiche l’échéance renvoyée par le serveur et relit l’équipe", async () => {
    const availableAt = tomorrow();
    const error = Object.assign(
      new ApiError("Délai de modification.", 409, "TEAM_PROFILE_COOLDOWN"),
      { teamProfileCooldown: { field: "name", availableAt } },
    );
    vi.spyOn(apiClient, "renameMyTeam").mockRejectedValue(error);
    const { onTeamChanged } = open();
    fireEvent.change(screen.getByRole("textbox", { name: "Nom de l’équipe" }), {
      target: { value: "Les Relais" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le nom" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Nom modifiable à partir du/,
    );
    expect(
      screen.getByRole("textbox", { name: "Nom de l’équipe" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ajouter une photo" }),
    ).toBeEnabled();
    expect(onTeamChanged).toHaveBeenCalledOnce();
  });

  it("attend la confirmation pour retirer la photo", async () => {
    const remove = vi.spyOn(apiClient, "deleteTeamAvatar").mockResolvedValue({
      ...captainTeam(),
      avatarEditableAt: tomorrow(),
    });
    open({ ...captainTeam(), avatarUrl: "/api/teams/team-1/avatar?v=1" });
    fireEvent.click(screen.getByRole("button", { name: "Retirer la photo" }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Retirer" }));
    expect(await screen.findByText("Photo de l’équipe retirée.")).toBeVisible();
  });

  it("explique pourquoi un fichier illisible ne peut pas être envoyé", async () => {
    const upload = vi.spyOn(apiClient, "uploadTeamAvatar");
    open();
    fireEvent.change(screen.getByLabelText("Choisir une photo d’équipe"), {
      target: {
        files: [new File(["texte"], "test.txt", { type: "text/plain" })],
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choisis une image",
    );
    expect(upload).not.toHaveBeenCalled();
  });
});
