import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import GuildMasterModal from "./GuildMasterModal";
import { apiClient } from "../services/apiClient";

// Fenêtre rendue simplement, comme dans ReportPlayerModal.test.tsx. Une vraie IonModal
// encore en train de s'ouvrir à la fin du dernier test se refermait après la fin du
// fichier, quand `document` n'existait plus : la CI échouait au hasard.
vi.mock("@ionic/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@ionic/react")>()),
  IonModal: ({ isOpen, children }: { isOpen: boolean; children: ReactNode }) =>
    isOpen ? <div role="dialog">{children}</div> : null,
}));

vi.mock("../services/apiClient", () => ({
  COACH_GOAL_MAX_LENGTH: 200,
  apiClient: {
    getCoachWeeklyReport: vi.fn(),
    updateCoachSettings: vi.fn(),
  },
}));

describe("GuildMasterModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("affiche le bilan hebdomadaire quand il est chargé", async () => {
    vi.mocked(apiClient.getCoachWeeklyReport).mockResolvedValueOnce({
      enabled: true,
      report: {
        id: "rep-1",
        playerId: "p1",
        year: 2026,
        weekNumber: 47,
        summary: {
          totalDistanceMeters: 18500,
          totalDurationSeconds: 5400,
          activityCount: 3,
          elevationGainMeters: 140,
        },
        goal: { text: null, raceDate: null },
        advice: {
          actions: ["Garde au moins 1 jour de repos complet."],
          warnings: [],
        },
        reportText: "Très bon travail ! Votre endurance progresse.",
        createdAt: "2026-11-18T10:00:00Z",
      },
    });

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByText("Très bon travail ! Votre endurance progresse."),
      ).toBeInTheDocument();
    });

    expect(screen.getByText("Coach IA")).toBeInTheDocument();
    expect(screen.getByText("Message du Coach IA")).toBeInTheDocument();
    expect(
      screen.queryByText(/Maître|Guilde|parchemin/i),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Semaine 47 • 2026")).toBeInTheDocument();
    expect(screen.getByText("18,5")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Choisir un objectif" }),
    ).toBeInTheDocument();
  });

  it("affiche l'objectif, les choses à faire et les points d'attention", async () => {
    vi.mocked(apiClient.getCoachWeeklyReport).mockResolvedValueOnce({
      enabled: true,
      report: {
        id: "rep-2",
        playerId: "p1",
        year: 2026,
        weekNumber: 48,
        summary: {
          totalDistanceMeters: 15000,
          totalDurationSeconds: 5400,
          activityCount: 2,
          elevationGainMeters: 40,
        },
        goal: { text: "Courir un marathon", raceDate: "2027-04-11" },
        advice: {
          actions: [
            "Vise environ 36 km de course à pied sur la semaine en 3 sorties.",
            "Sortie longue : 18 km en endurance fondamentale.",
          ],
          warnings: [
            "Tu as déjà fait 15 km, soit +50 % par rapport à la semaine dernière.",
          ],
        },
        reportText: "Belle semaine, Arthur !",
        createdAt: "2026-11-25T10:00:00Z",
      },
    });

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    // On se limite au bilan affiché par ce test.
    const pane = (await screen.findByText("Belle semaine, Arthur !")).closest(
      ".coach-report-container",
    ) as HTMLElement;
    expect(
      within(pane).getByText(
        "Objectif : « Courir un marathon » · le 11 avril 2027",
      ),
    ).toBeInTheDocument();
    const actions = within(pane).getByRole("region", {
      name: "À faire cette semaine",
    });
    expect(within(actions).getAllByRole("listitem")).toHaveLength(2);
    expect(
      within(actions).getByText(
        "Sortie longue : 18 km en endurance fondamentale.",
      ),
    ).toBeInTheDocument();
    expect(
      within(
        within(pane).getByRole("region", { name: "Points d'attention" }),
      ).getByText(/\+50 %/),
    ).toBeInTheDocument();
  });

  it("modifie l'objectif sans quitter le bilan, puis recharge le bilan", async () => {
    const report = (text: string) => ({
      enabled: true,
      report: {
        id: "rep-3",
        playerId: "p1",
        year: 2026,
        weekNumber: 49,
        summary: {
          totalDistanceMeters: 0,
          totalDurationSeconds: 0,
          activityCount: 0,
          elevationGainMeters: 0,
        },
        goal: { text, raceDate: null },
        advice: {
          actions: ["Garde au moins 1 jour de repos complet."],
          warnings: [],
        },
        reportText: `Contexte pour ${text}.`,
        createdAt: "2026-12-03T10:00:00Z",
      },
    });
    vi.mocked(apiClient.getCoachWeeklyReport)
      .mockResolvedValueOnce(report("Courir un 10 km"))
      .mockResolvedValueOnce(report("Courir un semi-marathon"));
    vi.mocked(apiClient.updateCoachSettings).mockResolvedValueOnce({
      coachEnabled: true,
      coachGoalText: "Courir un semi-marathon",
      coachRaceDate: null,
    });

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    const pane = (
      await screen.findByText("Contexte pour Courir un 10 km.")
    ).closest(".coach-report-container") as HTMLElement;
    fireEvent.click(
      within(pane).getByRole("button", { name: "Modifier l'objectif" }),
    );
    const form = within(pane).getByRole("form", { name: "Objectif sportif" });
    expect(within(form).getByLabelText("Objectif")).toHaveValue(
      "Courir un 10 km",
    );
    fireEvent.click(
      within(form).getByRole("button", { name: "Courir un semi-marathon" }),
    );
    fireEvent.click(
      within(form).getByRole("button", { name: "Enregistrer l'objectif" }),
    );

    expect(
      await screen.findByText("Contexte pour Courir un semi-marathon."),
    ).toBeInTheDocument();
    expect(apiClient.updateCoachSettings).toHaveBeenCalledWith({
      coachGoalText: "Courir un semi-marathon",
      coachRaceDate: null,
    });
    expect(apiClient.getCoachWeeklyReport).toHaveBeenCalledTimes(2);
  });

  it("affiche l'écran d'incitation quand le coach est désactivé", async () => {
    vi.mocked(apiClient.getCoachWeeklyReport).mockResolvedValueOnce({
      enabled: false,
      report: null,
    });

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Le Coach IA est désactivé")).toBeInTheDocument();
    });

    expect(
      screen.getByText(/Pour que le Coach IA analyse vos kilomètres/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Maître|Guilde/)).not.toBeInTheDocument();
    expect(screen.getByText("Ouvrir les Paramètres")).toBeInTheDocument();
  });

  it("annonce un bilan indisponible quand le coach ne répond pas", async () => {
    vi.mocked(apiClient.getCoachWeeklyReport).mockRejectedValueOnce(
      "hors ligne",
    );

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Bilan indisponible")).toBeInTheDocument();
    expect(
      screen.getByText("Impossible de joindre le Coach IA."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/parchemin/i)).not.toBeInTheDocument();
  });

  it("ne propose plus de discussion avec le coach", async () => {
    vi.mocked(apiClient.getCoachWeeklyReport).mockResolvedValueOnce({
      enabled: false,
      report: null,
    });

    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GuildMasterModal isOpen={true} onClose={vi.fn()} />
      </MemoryRouter>,
    );

    await screen.findByText("Le Coach IA est désactivé");
    expect(screen.queryByText("Discussion")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Votre question" }),
    ).not.toBeInTheDocument();
  });
});
