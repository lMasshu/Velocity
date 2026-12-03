import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import Defis from "./Defis";
import { apiClient } from "../services/apiClient";
import * as geolocation from "../hooks/useGeolocationTracker";
import * as watchLink from "../hooks/useWatchLink";
import * as quests from "../services/questGenerator";
import * as outbox from "../services/workoutOutbox";
import { withAuth } from "../test/authTestUtils";

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  vi.spyOn(apiClient, "getDailyQuestOffers").mockImplementation(
    async (sport) =>
      sport === "swim"
        ? [{ type: "swim", targetMeters: 500, rewardXp: 200 }]
        : [
            {
              type: "loop",
              targetMeters: 1800,
              difficulty: "hard",
              label: "Soutenu",
              rewardXp: 225,
            },
            {
              type: "poi",
              targetMeters: 1200,
              difficulty: "easy",
              label: "Accessible",
              rewardXp: 175,
            },
            {
              type: "distance",
              targetMeters: sport === "bike" ? 12000 : 3000,
              difficulty: "medium",
              label: "Intermédiaire",
              rewardXp: 200,
            },
          ],
  );
});

describe("Defis Page (Quêtes et Raids)", () => {
  it("affiche le Dragon et le boss de la région choisie, même sans position", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    const stats = {
      currentHealth: 75,
      maxHealth: 100,
      personalDamage: 25,
      expiresAt: null,
      zone: null,
    };
    vi.spyOn(apiClient, "listRaids").mockImplementation(async (view) =>
      view === "recent"
        ? [
            {
              ...stats,
              id: "ancien",
              name: "Dragon précédent",
              status: "settling",
              scope: "national",
            },
          ]
        : [
            {
              ...stats,
              id: "dragon",
              name: "Dragon des forêts",
              status: "active",
              scope: "national",
            },
            {
              ...stats,
              id: "bretagne",
              name: "Gardien — Bretagne",
              status: "completed",
              scope: "regional",
              regionCode: "53",
            },
            {
              ...stats,
              id: "corse",
              name: "Gardien — Corse",
              status: "active",
              scope: "regional",
              regionCode: "94",
            },
          ],
    );
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("heading", { name: "Dragon des forêts" }),
    ).toBeVisible();
    expect(screen.getByText("Résultat : En attente")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Région du raid"), {
      target: { value: "53" },
    });
    expect(
      screen.getByRole("heading", { name: "Gardien — Bretagne" }),
    ).toBeVisible();
    expect(screen.getByText("Boss vaincu")).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Gardien — Corse" }),
    ).not.toBeInTheDocument();
  });

  it("adapte le défi au vélo et réserve la natation à une montre liée", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    const watch = vi.spyOn(watchLink, "useWatchLink").mockReturnValue({
      status: null,
      isBusy: false,
      error: null,
      link: vi.fn(),
      refresh: vi.fn(),
      openSettings: vi.fn(),
    });
    const view = (
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>
    );
    const { rerender } = render(view);
    expect(
      screen.queryByRole("option", { name: "Natation" }),
    ).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Sport de la quête" }),
      {
        target: { value: "bike" },
      },
    );
    expect(await screen.findByText(/12 km à parcourir/)).toBeInTheDocument();
    watch.mockReturnValue({
      ...watch.mock.results[0].value,
      status: {
        state: "linked",
        platform: "android",
        heartRateAuthorized: false,
      },
    });
    rerender(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>,
    );
    expect(screen.getByRole("option", { name: "Natation" })).toBeVisible();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Sport de la quête" }),
      {
        target: { value: "swim" },
      },
    );
    expect(
      await screen.findByText("Défi de natation · 500 m · 200 XP"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Boucle" }),
    ).not.toBeInTheDocument();
  });
  it("présente les quêtes en premier et affiche la contribution confirmée", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    vi.spyOn(apiClient, "listRaids").mockImplementation(async (view) =>
      view === "recent"
        ? []
        : [
            {
              id: "boss",
              name: "Géant Skelette",
              status: "active",
              currentHealth: 58,
              maxHealth: 100,
              personalDamage: 42,
              expiresAt: null,
              zone: { type: "MultiPolygon", coordinates: [] },
            },
          ],
    );
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        {withAuth(<Defis />)}
      </MemoryRouter>,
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
    expect(await screen.findByText("Géant Skelette")).toBeInTheDocument();
    expect(
      screen.getByText("Ta contribution : 42 dégâts confirmés"),
    ).toBeInTheDocument();
    expect(screen.getByText("Aucun raid terminé.")).toBeInTheDocument();
  });

  it("renders the daily quest entry points without raid data", () => {
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>,
    );
    expect(
      screen.getByText("Raids indisponibles pour le moment."),
    ).toBeInTheDocument();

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
    vi.mocked(apiClient.getDailyQuestOffers).mockResolvedValue([
      {
        type: "distance",
        difficulty: "hard",
        label: "Soutenu",
        targetMeters: 8000,
        rewardXp: 225,
      },
    ]);
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/8 km à parcourir/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Soutenu" })).toBeInTheDocument();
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
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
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
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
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
          <MemoryRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
            initialEntries={["/defis"]}
          >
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
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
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
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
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

  it("garde Découverte indisponible quand la recherche ne trouve aucun lieu proche", async () => {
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
    const findPoi = vi
      .spyOn(quests, "findNearbyPoiTarget")
      .mockRejectedValue(new quests.QuestPoiUnavailableError());
    vi.spyOn(quests, "generateRandomQuest").mockRejectedValue(
      new Error("Routage indisponible"),
    );
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
        <Link to="/amis">Aller aux amis</Link>
        <Link to="/defis">Revenir aux défis</Link>
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("heading", { name: /Découverte/ }),
    ).toBeInTheDocument();
    await waitFor(() => expect(findPoi).toHaveBeenCalled());
    expect(screen.getByRole("heading", { name: "Boucle" })).toBeInTheDocument();
    const initialLookups = findPoi.mock.calls.length;
    await act(async () => fireEvent.click(screen.getByText("Aller aux amis")));
    await act(async () =>
      fireEvent.click(screen.getByText("Revenir aux défis")),
    );
    expect(apiClient.getDailyQuestOffers).toHaveBeenCalledTimes(2);
    expect(findPoi).toHaveBeenCalledTimes(initialLookups);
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
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>,
    );
    const launch = screen.getByRole("button", {
      name: "Lancer la quête : Défi de distance",
    });
    await waitFor(() => expect(launch).toBeEnabled());
    expect(
      screen.getByText("En attente d’une position GPS précise"),
    ).toBeVisible();
    fireEvent.click(launch);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Le chrono n’a pas commencé.",
    );
    expect(start).not.toHaveBeenCalled();
  });
});
