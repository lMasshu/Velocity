import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import Defis from "./Defis";
import { apiClient } from "../../services/apiClient";
import * as geolocation from "../../hooks/useGeolocationTracker";
import * as watchLink from "../../hooks/useWatchLink";
import * as quests from "../../services/questGenerator";
import * as outbox from "../../services/workoutOutbox";
import { withAuth } from "../../test/authTestUtils";

afterEach(() => vi.restoreAllMocks());
beforeEach(() => {
  // Le flux des défis collectifs se met en cache : chaque test part d'un état vide.
  localStorage.clear();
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

describe("Page Défis (défis du jour et défis collectifs)", () => {
  it("affiche le défi national et celui de la région choisie, même sans position", async () => {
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
              id: "precedent",
              name: "France",
              status: "settling",
              scope: "national",
            },
          ]
        : [
            {
              ...stats,
              id: "national",
              name: "France",
              status: "active",
              scope: "national",
            },
            {
              ...stats,
              id: "bretagne",
              name: "Bretagne",
              status: "completed",
              scope: "regional",
              regionCode: "53",
              regionName: "Bretagne",
            },
            {
              ...stats,
              id: "corse",
              name: "Corse",
              status: "active",
              scope: "regional",
              regionCode: "94",
              regionName: "Corse",
            },
          ],
    );
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );
    expect(
      await screen.findByRole("heading", { name: "France" }),
    ).toBeVisible();
    expect(screen.queryByText("Résultat en attente")).not.toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Bretagne" }),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Région du défi collectif"), {
      target: { value: "53" },
    });
    expect(screen.getByRole("heading", { name: "Bretagne" })).toBeVisible();
    expect(screen.getByText("Objectif collectif atteint")).toBeVisible();
    // Affichées ensemble, les deux barres se distinguent par le nom du défi.
    expect(
      screen.getByRole("progressbar", {
        name: "Progression collective : France",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("progressbar", {
        name: "Progression collective : Bretagne",
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Corse" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/\bPV\b|boss|raid|dégâts/i),
    ).not.toBeInTheDocument();
  });

  it("annonce les résultats des défis collectifs et le prochain défi", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    const stats = {
      currentHealth: 0,
      maxHealth: 250_000,
      personalDamage: 1,
      zone: null,
    };
    vi.spyOn(apiClient, "listRaids").mockImplementation(async (view) =>
      view === "recent"
        ? [
            {
              ...stats,
              id: "normandie",
              name: "Normandie",
              status: "completed",
              scope: "regional",
              regionCode: "28",
              regionName: "Normandie",
              expiresAt: null,
            },
            {
              ...stats,
              id: "semaine-velo",
              name: "Semaine du vélo",
              status: "expired",
              currentHealth: 12_000,
              expiresAt: null,
            },
            {
              ...stats,
              id: "france-precedent",
              name: "France",
              status: "settling",
              scope: "national",
              expiresAt: null,
            },
          ]
        : [
            {
              ...stats,
              id: "national",
              name: "France",
              status: "completed",
              scope: "national",
              // 2 h 5 min avant le prochain cycle.
              expiresAt: new Date(Date.now() + 125 * 60_000).toISOString(),
            },
          ],
    );
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("Nouveau défi dans 2 h 5 min"),
    ).toBeVisible();
    expect(screen.getByText("Ta contribution : 1 point")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Historique" }));
    const history = await screen.findByRole("list");
    expect(
      within(history).getByText("Objectif collectif atteint"),
    ).toBeVisible();
    expect(within(history).getByText("Objectif non atteint")).toBeVisible();
    expect(within(history).getByText("Résultat en attente")).toBeVisible();
    // La région n'est pas répétée : le nom du défi régional est déjà celui de la région.
    expect(within(history).getAllByText("Normandie")).toHaveLength(1);
    expect(within(history).getByText("Régional")).toBeVisible();
    expect(within(history).getByText("Événement")).toBeVisible();
    expect(within(history).getByText("National")).toBeVisible();
    expect(
      screen.queryByText(/Boss|vaincu|Renouvellement|Résultat :/),
    ).not.toBeInTheDocument();
  });

  it("classe en national les anciens défis nationaux, antérieurs aux cycles", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    // Sans cycle, l'API ne leur donne aucune portée : sans la liste des anciens
    // nationaux, ils passeraient pour des événements.
    const legacy = {
      currentHealth: 2_500_000,
      maxHealth: 2_500_000,
      personalDamage: 0,
      expiresAt: null,
      zone: null,
      scope: null,
    };
    vi.spyOn(apiClient, "listRaids").mockImplementation(async (view) =>
      view === "recent"
        ? [
            {
              ...legacy,
              id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              name: "France métropolitaine",
              status: "expired",
            },
            {
              ...legacy,
              id: "bbbbbbbc-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              name: "France",
              status: "expired",
            },
            {
              ...legacy,
              id: "semaine-velo",
              name: "Semaine du vélo",
              status: "expired",
            },
          ]
        : [],
    );
    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Historique" }));
    // Attend la liste de l'historique, pas une autre liste de la page.
    const history = (await screen.findByText("France métropolitaine")).closest(
      "ul",
    );
    if (!(history instanceof HTMLElement)) {
      throw new Error("Liste de l’historique introuvable");
    }
    const entry = (name: string) => {
      const item = within(history).getByText(name).closest("li");
      if (!(item instanceof HTMLElement)) {
        throw new Error(`Entrée introuvable : ${name}`);
      }
      return within(item);
    };
    expect(entry("France métropolitaine").getByText("National")).toBeVisible();
    expect(entry("France").getByText("National")).toBeVisible();
    expect(entry("Semaine du vélo").getByText("Événement")).toBeVisible();
  });

  it("distingue l’échec du flux actif et une réponse vide après réessai", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    vi.spyOn(apiClient, "listRaids")
      .mockRejectedValueOnce(new Error("Réseau inaccessible"))
      .mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={["/defis"]}>
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );

    const section = screen.getByRole("region", { name: "Défis collectifs" });
    expect(
      await within(section).findByText(
        "Défis collectifs indisponibles pour le moment.",
      ),
    ).toBeVisible();
    fireEvent.click(within(section).getByRole("button", { name: "Réessayer" }));
    expect(
      await within(section).findByText("Aucun défi collectif disponible."),
    ).toBeVisible();
    // Sans aucun défi, le bloc régional n'affiche pas de liste vide.
    expect(
      within(section).queryByLabelText("Région du défi collectif"),
    ).not.toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Historique" }),
    ).toBeEnabled();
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
    fireEvent.change(screen.getByRole("combobox", { name: "Sport du défi" }), {
      target: { value: "bike" },
    });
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
    fireEvent.change(screen.getByRole("combobox", { name: "Sport du défi" }), {
      target: { value: "swim" },
    });
    expect(
      await screen.findByText("Natation · 500 m · +200 points de progression"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Lancer le défi de natation" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Boucle" }),
    ).not.toBeInTheDocument();
  });
  it("présente les défis du jour en premier et affiche la contribution confirmée", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    vi.spyOn(apiClient, "listRaids").mockImplementation(async (view) =>
      view === "recent"
        ? []
        : [
            {
              id: "evenement",
              name: "Semaine du vélo",
              status: "active",
              currentHealth: 35,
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
    const dailyHeading = screen.getByRole("heading", {
      name: "Défis du jour",
    });
    const collectiveHeading = screen.getByRole("heading", {
      name: "Défis collectifs",
    });
    expect(
      dailyHeading.compareDocumentPosition(collectiveHeading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      await screen.findByRole("heading", { name: "Semaine du vélo" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Ta contribution : 42 points")).toBeInTheDocument();
    expect(
      screen
        .getByRole("progressbar", {
          name: "Progression collective : Semaine du vélo",
        })
        .getAttribute("aria-valuetext")
        ?.replace(/\s/g, " "),
    ).toBe("65 points sur 100 (65 %)");
    fireEvent.click(
      within(
        screen.getByRole("region", { name: "Défis collectifs" }),
      ).getByRole("button", { name: "Historique" }),
    );
    expect(
      await screen.findByText("Aucun défi collectif terminé."),
    ).toBeInTheDocument();
  });

  it("affiche les entrées des défis du jour sans données de défi collectif", async () => {
    vi.spyOn(apiClient, "watchRaids").mockResolvedValue();
    vi.spyOn(apiClient, "listRaids").mockRejectedValue(
      new Error("Réseau inaccessible"),
    );
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        {withAuth(<Defis />)}
      </MemoryRouter>,
    );
    expect(
      await screen.findByText("Défis collectifs indisponibles pour le moment."),
    ).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Défis du jour" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Boucle" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Découverte" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Distance libre" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/quête|\bXP\b/i)).not.toBeInTheDocument();
  });

  it("affiche la récompense en points de progression, forme longue pour les lecteurs d’écran", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    render(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={["/defis"]}
      >
        <Defis />
      </MemoryRouter>,
    );
    const shortReward = await screen.findByText("+225 pts");
    expect(shortReward).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("+225 points de progression")).toHaveClass(
      "sq-visually-hidden",
    );
    expect(screen.queryByText(/\bXP\b/)).not.toBeInTheDocument();
  });

  it("adapte la distance au niveau et signale un défi encore disponible", async () => {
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
      await screen.findByRole("img", { name: "Défi du jour à réaliser" }),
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
      await screen.findByText("Tu as réussi ton défi du jour."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: "Défi du jour à réaliser" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer le défi/ }),
    ).not.toBeInTheDocument();
  });

  it("annonce les points de progression gagnés, au singulier pour un point", async () => {
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue({
      id: "quest",
      day: "2026-11-26",
      startedAt: 1000,
      expiresAt: 2000,
      status: "completed",
      xpEarned: 1,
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
      await screen.findByText("Défi réussi · +1 point de progression"),
    ).toBeInTheDocument();
  });

  it("met en avant la tentative active sans proposer de lancer un autre défi", async () => {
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
    expect(await screen.findByText("Défi en cours")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Abandonner la tentative" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer le défi/ }),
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
      expect(screen.getByText("Défi en cours")).toBeInTheDocument();

      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByText("Défi en cours")).toBeInTheDocument();
      await act(async () => vi.advanceTimersByTimeAsync(1000));

      expect(screen.queryByText("Défi en cours")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", {
          name: "Lancer le défi : Distance libre",
        }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("attend la récupération locale avant de proposer un autre défi", async () => {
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
        name: "Lancer le défi : Distance libre",
      }),
    ).toBeDisabled();

    hasPending.mockResolvedValue(true);
    markRecovered();

    expect(await screen.findByText(/Objectif atteint/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Lancer le défi/ }),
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
    await screen.findByRole("img", { name: "Défi du jour à réaliser" });
    getQuest.mockResolvedValue({
      id: "completed-on-another-device",
      day: "2026-11-26",
      startedAt: 1000,
      expiresAt: 2000,
      status: "completed",
    });

    fireEvent(document, new Event("visibilitychange"));

    expect(
      await screen.findByText("Tu as réussi ton défi du jour."),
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
      screen.getByRole("heading", { name: "Distance libre" }),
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
      name: "Lancer le défi : Distance libre",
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
