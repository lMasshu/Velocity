import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import { TEAM_RATE_LIMIT_MESSAGE } from "../../services/teamErrors";
import type { MyTeamDto } from "../../services/teamsDto";
import { LAST_SPORT_KEY } from "../../services/workoutSport";
import TeamCreateForm from "./TeamCreateForm";
import { captainTeam, deferred } from "./teamTestData";

function renderForm() {
  const onCreated = vi.fn();
  const onAlreadyInTeam = vi.fn();
  render(
    <TeamCreateForm onCreated={onCreated} onAlreadyInTeam={onAlreadyInTeam} />,
  );
  return { onCreated, onAlreadyInTeam };
}

function typeName(name: string) {
  fireEvent.change(screen.getByLabelText("Nom de l’équipe"), {
    target: { value: name },
  });
}

function submit() {
  fireEvent.click(
    screen.getByRole("button", { name: /Créer l’équipe|Création/ }),
  );
}

describe("création d'une équipe", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(LAST_SPORT_KEY);
  });

  it("présente le formulaire et propose la course sans dernier sport", () => {
    renderForm();

    expect(
      screen.getByRole("heading", { name: "Créer une équipe" }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Nom de l’équipe"),
    ).toHaveAccessibleDescription(
      "De 3 à 40 caractères, visible par les joueurs que tu invites et les équipes que tu affrontes.",
    );
    expect(screen.getByRole("radio", { name: "Course" })).toBeChecked();
  });

  it("préremplit le sport avec le dernier sport enregistré", () => {
    localStorage.setItem(LAST_SPORT_KEY, "bike");
    renderForm();

    expect(screen.getByRole("radio", { name: "Vélo" })).toBeChecked();
  });

  it("refuse un nom trop court sans appeler l'API et rend le focus au champ", () => {
    const create = vi.spyOn(apiClient, "createTeam");
    renderForm();

    typeName("  ab  ");
    submit();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Le nom doit contenir de 3 à 40 caractères.",
    );
    const field = screen.getByLabelText("Nom de l’équipe");
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription(
      /affrontes\. Le nom doit contenir de 3 à 40 caractères\./,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("crée l'équipe avec le nom sans ses espaces et le sport choisi", async () => {
    const team = captainTeam({ sport: { current: "trail", next: null } });
    const create = vi.spyOn(apiClient, "createTeam").mockResolvedValue(team);
    const { onCreated } = renderForm();

    typeName("  Les Foulées  ");
    fireEvent.click(screen.getByRole("radio", { name: "Trail" }));
    submit();

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(team));
    expect(create).toHaveBeenCalledWith({
      name: "Les Foulées",
      sport: "trail",
    });
  });

  it("annonce l'envoi et ignore un second envoi", async () => {
    const creation = deferred<MyTeamDto>();
    const create = vi
      .spyOn(apiClient, "createTeam")
      .mockReturnValue(creation.promise);
    const { onCreated } = renderForm();

    typeName("Les Foulées");
    submit();
    const button = screen.getByRole("button", { name: "Création…" });
    expect(button).toHaveAttribute("aria-disabled", "true");

    submit();
    expect(create).toHaveBeenCalledOnce();

    creation.resolve(captainTeam());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  });

  it("affiche le refus de l'API sans marquer le nom comme invalide", async () => {
    vi.spyOn(apiClient, "createTeam").mockRejectedValue(
      new ApiError("Nom d’équipe (3 à 40 caractères) ou sport invalide.", 400),
    );
    const { onCreated } = renderForm();

    typeName("Les Foulées");
    submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Nom d’équipe (3 à 40 caractères) ou sport invalide.",
    );
    expect(screen.getByLabelText("Nom de l’équipe")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Créer l’équipe" }),
    ).toHaveAttribute("aria-disabled", "false");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("affiche un texte de repli pour une panne et un texte propre au limiteur", async () => {
    const create = vi
      .spyOn(apiClient, "createTeam")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new ApiError("Too Many Requests", 429));
    renderForm();

    typeName("Les Foulées");
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de créer l’équipe. Réessaie.",
    );

    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      TEAM_RATE_LIMIT_MESSAGE,
    );
  });

  it("prévient l'onglet quand j'ai déjà une équipe", async () => {
    vi.spyOn(apiClient, "createTeam").mockRejectedValue(
      new ApiError("Tu fais déjà partie d’une équipe.", 409, "ALREADY_IN_TEAM"),
    );
    const { onAlreadyInTeam, onCreated } = renderForm();

    typeName("Les Foulées");
    submit();

    await waitFor(() =>
      expect(onAlreadyInTeam).toHaveBeenCalledWith(
        "Tu fais déjà partie d’une équipe.",
      ),
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
