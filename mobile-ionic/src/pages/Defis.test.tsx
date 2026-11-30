import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import { MemoryRouter } from "react-router-dom";
import Defis from "./Defis";
import { apiClient } from "../services/apiClient";
import * as geolocation from "../hooks/useGeolocationTracker";
import * as quests from "../services/questGenerator";
import * as outbox from "../services/workoutOutbox";
import { withAuth } from "../test/authTestUtils";

afterEach(() => vi.restoreAllMocks());

describe("Defis Page (Quêtes et Raids)", () => {
  it("présente les quêtes en premier et replie les données de démonstration du raid", () => {
    render(
      <IonReactRouter>
        <Defis playerLevel={10} />
      </IonReactRouter>,
    );
    expect(screen.getAllByText("Défis").length).toBeGreaterThan(0);
    expect(screen.getByText(/Choisis un objectif/i)).toBeInTheDocument();
    const questsHeading = screen.getByRole("heading", {
      name: "Quêtes du jour",
    });
    const raidHeading = screen.getByRole("heading", { name: "Boss de raid" });
    expect(
      questsHeading.compareDocumentPosition(raidHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText("Voir l’aperçu du raid").closest("details"),
    ).not.toHaveAttribute("open");
    expect(screen.getByText("Titan de la ville")).toBeInTheDocument();
    expect(screen.getByText(/580 000 \/ 1 000 000 PV/i)).toBeInTheDocument();
    expect(screen.getByText(/Exemple de contribution/i)).toBeInTheDocument();
    expect(screen.getByText("860 points")).toBeInTheDocument();
  });

  it("renders scope filters and the daily quest entry point", () => {
    render(
      <IonReactRouter>
        <Defis />
      </IonReactRouter>,
    );
    expect(screen.getByText("Local")).toBeInTheDocument();
    expect(screen.getByText("National")).toBeInTheDocument();
    expect(screen.getByText("Mondial")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Quêtes du jour" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Boucle" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Découverte" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Défi de distance" }),
    ).toBeInTheDocument();
  });

  it("adapte la distance au niveau et signale une quête encore disponible", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis playerLevel={10} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Soutenu · 8 km à parcourir")).toBeInTheDocument();
    expect(
      await screen.findByRole("img", { name: "Quête du jour à réaliser" }),
    ).toBeInTheDocument();
  });

  it("retire la pastille après une réussite confirmée", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue({
      id: "quest",
      day: "2026-11-26",
      startedAt: 1000,
      expiresAt: 2000,
      status: "completed",
    });
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis />
      </MemoryRouter>,
    );
    expect(
      await screen.findByText("Tu as réussi ta quête du jour."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Quête du jour à réaliser" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer la quête/ }),
    ).not.toBeInTheDocument();
  });

  it("met en avant la tentative active sans proposer de lancer une autre quête", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue({
      id: "active",
      day: "2026-11-26",
      startedAt: 1000,
      expiresAt: 2000,
      status: "active",
    });
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis />
      </MemoryRouter>,
    );
    expect(await screen.findByText("Quête en cours")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Abandonner la tentative" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer la quête/ }),
    ).not.toBeInTheDocument();
  });

  it("rafraîchit les propositions à l’échéance sans quitter Défis", async () => {
    vi.useFakeTimers();
    try {
      const expiresAt = Date.now() + 1000;
      const attempt = {
        id: "expires",
        day: "2026-11-26",
        startedAt: expiresAt - 300_000,
        expiresAt,
        status: "active",
      } as const;
      vi.spyOn(apiClient, "getDailyQuest")
        .mockResolvedValueOnce(attempt)
        .mockResolvedValueOnce({ ...attempt })
        .mockResolvedValue(null);
      await act(async () => {
        render(
          <MemoryRouter initialEntries={["/defis"]}>
            <Defis />
          </MemoryRouter>,
        );
      });
      expect(screen.getByText("Quête en cours")).toBeInTheDocument();

      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByText("Quête en cours")).toBeInTheDocument();
      await act(async () => vi.advanceTimersByTimeAsync(1000));

      expect(screen.queryByText("Quête en cours")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "Lancer la quête : Défi de distance",
        }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("attend la récupération locale avant de proposer une autre quête", async () => {
    let markRecovered!: () => void;
    const recovery = new Promise<void>((resolve) => {
      markRecovered = resolve;
    });
    const hasPending = vi
      .spyOn(outbox, "hasPendingDailyQuest")
      .mockResolvedValue(false);
    vi.spyOn(outbox, "hasRejectedDailyQuest").mockResolvedValue(false);
    const recover = vi
      .spyOn(outbox, "recoverQuestProofs")
      .mockReturnValue(recovery);
    const getQuest = vi
      .spyOn(apiClient, "getDailyQuest")
      .mockResolvedValue(null);
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );
    expect(getQuest).not.toHaveBeenCalled();
    expect(recover).toHaveBeenCalledWith(expect.any(String), true);
    expect(
      screen.getByRole("button", {
        name: "Lancer la quête : Défi de distance",
      }),
    ).toBeDisabled();

    hasPending.mockResolvedValue(true);
    markRecovered();

    expect(await screen.findByText(/Objectif atteint/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer la quête/ }),
    ).not.toBeInTheDocument();
  });

  it("rafraîchit le quota quand Défis revient au premier plan", async () => {
    const getQuest = vi
      .spyOn(apiClient, "getDailyQuest")
      .mockResolvedValue(null);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis />
      </MemoryRouter>,
    );
    await screen.findByRole("img", { name: "Quête du jour à réaliser" });
    getQuest.mockResolvedValue({
      id: "completed-on-another-device",
      day: "2026-11-26",
      startedAt: 1000,
      expiresAt: 2000,
      status: "completed",
    });

    fireEvent(document, new Event("visibilitychange"));

    expect(
      await screen.findByText("Tu as réussi ta quête du jour."),
    ).toBeInTheDocument();
  });

  it("masque Découverte quand la recherche ne trouve aucun lieu proche", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    vi.spyOn(geolocation, "useGeolocationTracker").mockReturnValue({
      position: {
        coords: [2, 48],
        latitude: 48,
        longitude: 2,
        altitude: null,
        speed: null,
        accuracy: 5,
        timestamp: 1000,
      },
      status: "tracking",
      error: null,
      resetSpeedHistory: vi.fn(),
      retry: vi.fn(),
    });
    vi.spyOn(quests, "findNearbyPoiTarget").mockRejectedValue(
      new quests.QuestPoiUnavailableError(),
    );
    vi.spyOn(quests, "generateRandomQuest").mockRejectedValue(
      new Error("Routage indisponible"),
    );
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis />
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Découverte" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("heading", { name: "Boucle" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Défi de distance" }),
    ).toBeInTheDocument();
  });

  it("ne démarre pas le chrono tant que le GPS est trop imprécis", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    const start = vi.spyOn(apiClient, "startDailyQuest");
    vi.spyOn(geolocation, "useGeolocationTracker").mockReturnValue({
      position: {
        coords: [2, 48],
        latitude: 48,
        longitude: 2,
        altitude: null,
        speed: null,
        accuracy: 60,
        timestamp: Date.now(),
      },
      status: "tracking",
      error: null,
      resetSpeedHistory: vi.fn(),
      retry: vi.fn(),
    });
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        <Defis />
      </MemoryRouter>,
    );
    const launch = screen.getByRole("button", {
      name: "Lancer la quête : Défi de distance",
    });
    await waitFor(() => expect(launch).toBeEnabled());
    fireEvent.click(launch);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Le chrono n’a pas commencé.",
    );
    expect(start).not.toHaveBeenCalled();
  });
});
