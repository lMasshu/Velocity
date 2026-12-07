import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient, ApiError } from "../../services/apiClient";
import type { TeamSportScheduleDto } from "../../services/teamsDto";
import TeamSportSchedule from "./TeamSportSchedule";
import { deferred, localIso } from "./teamTestData";

const NEXT_MONDAY = localIso(2026, 11, 7, 1);
const RUN_ONLY: TeamSportScheduleDto = { current: "run", next: null };
const BIKE_NEXT: TeamSportScheduleDto = {
  current: "run",
  next: { sport: "bike", startsAt: NEXT_MONDAY },
};

function renderSchedule(schedule: TeamSportScheduleDto, isCaptain = true) {
  const onScheduled = vi.fn();
  const onTeamChanged = vi.fn();
  render(
    <TeamSportSchedule
      schedule={schedule}
      isCaptain={isCaptain}
      onScheduled={onScheduled}
      onTeamChanged={onTeamChanged}
    />,
  );
  return { onScheduled, onTeamChanged };
}

function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Changer le sport" }));
}

function validate() {
  fireEvent.click(
    screen.getByRole("button", { name: /Valider ce sport|Enregistrement/ }),
  );
}

describe("sport de la semaine d'une équipe", () => {
  afterEach(() => vi.restoreAllMocks());

  it("affiche le sport de la semaine et le changement programmé, sans réglage pour un membre", () => {
    renderSchedule(BIKE_NEXT, false);

    expect(
      screen.getByText("Sport de la semaine").closest("p"),
    ).toHaveTextContent("Sport de la semaine : Course");
    expect(screen.getByText(/Prochain sport/)).toHaveTextContent(
      "Prochain sport : Vélo, à partir du lundi 7 décembre à 01:00",
    );
    expect(
      screen.queryByRole("button", { name: "Changer le sport" }),
    ).not.toBeInTheDocument();
  });

  it("ouvre le choix du sport des semaines suivantes pour le capitaine", () => {
    renderSchedule(RUN_ONLY);

    const toggle = screen.getByRole("button", { name: "Changer le sport" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    openEditor();
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const picker = screen.getByRole("radiogroup", {
      name: "Sport à partir de lundi prochain",
    });
    expect(toggle).toHaveAttribute("aria-controls", picker.parentElement?.id);
    expect(screen.getByRole("radio", { name: "Course" })).toBeChecked();
    expect(
      screen.getByText(
        "Le changement prend effet lundi prochain, pour toute l’équipe.",
      ),
    ).toBeInTheDocument();
  });

  it("n'envoie rien tant que le sport choisi ne change pas", () => {
    const schedule = vi.spyOn(apiClient, "scheduleTeamSport");
    renderSchedule(RUN_ONLY);

    openEditor();
    const button = screen.getByRole("button", { name: "Valider ce sport" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    validate();

    expect(schedule).not.toHaveBeenCalled();
  });

  it("programme un nouveau sport, l'annonce et rend le focus au bouton", async () => {
    const saved: TeamSportScheduleDto = {
      current: "run",
      next: { sport: "trail", startsAt: NEXT_MONDAY },
    };
    const schedule = vi
      .spyOn(apiClient, "scheduleTeamSport")
      .mockResolvedValue(saved);
    const { onScheduled } = renderSchedule(RUN_ONLY);

    openEditor();
    fireEvent.click(screen.getByRole("radio", { name: "Trail" }));
    validate();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Trail à partir du lundi 7 décembre à 01:00.",
    );
    expect(schedule).toHaveBeenCalledWith("trail");
    expect(onScheduled).toHaveBeenCalledWith(saved);
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Changer le sport" }),
    ).toHaveFocus();
  });

  it("annule le changement programmé en revenant au sport actuel", async () => {
    vi.spyOn(apiClient, "scheduleTeamSport").mockResolvedValue(RUN_ONLY);
    renderSchedule(BIKE_NEXT);

    openEditor();
    expect(screen.getByRole("radio", { name: "Vélo" })).toBeChecked();
    expect(
      screen.getByText(/Choisir Course annule le changement programmé\./),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Course" }));
    validate();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Le sport reste Course.",
    );
  });

  it("signale l'envoi en cours et garde le choix ouvert après un échec", async () => {
    const saving = deferred<TeamSportScheduleDto>();
    const schedule = vi
      .spyOn(apiClient, "scheduleTeamSport")
      .mockReturnValue(saving.promise);
    const { onScheduled } = renderSchedule(RUN_ONLY);

    openEditor();
    fireEvent.click(screen.getByRole("radio", { name: "Vélo" }));
    validate();
    const button = screen.getByRole("button", { name: "Enregistrement…" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    validate();
    expect(schedule).toHaveBeenCalledOnce();

    saving.reject(new TypeError("Failed to fetch"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de changer le sport. Réessaie.",
    );
    expect(screen.getByRole("radio", { name: "Vélo" })).toBeChecked();
    expect(onScheduled).not.toHaveBeenCalled();
  });

  it("prévient l'onglet quand je ne suis plus capitaine", async () => {
    vi.spyOn(apiClient, "scheduleTeamSport").mockRejectedValue(
      new ApiError("Action réservée au capitaine.", 403, "NOT_CAPTAIN"),
    );
    const { onTeamChanged } = renderSchedule(RUN_ONLY);

    openEditor();
    fireEvent.click(screen.getByRole("radio", { name: "Vélo" }));
    validate();

    await waitFor(() =>
      expect(onTeamChanged).toHaveBeenCalledWith(
        "Action réservée au capitaine.",
      ),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
