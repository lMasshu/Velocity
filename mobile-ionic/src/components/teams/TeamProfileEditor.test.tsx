import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../services/apiClient";
import { captainTeam } from "./teamTestData";
import TeamProfileEditor from "./TeamProfileEditor";

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  ...(await import("./teamTestData")).ionOverlayMocks,
}));

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();

function open(team = captainTeam()) {
  const callbacks = { onTeamUpdated: vi.fn(), onTeamChanged: vi.fn() };
  render(<TeamProfileEditor team={team} {...callbacks} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Modifier le profil de l’équipe" }),
  );
  return callbacks;
}

describe("édition du profil d’équipe", () => {
  afterEach(() => vi.restoreAllMocks());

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
