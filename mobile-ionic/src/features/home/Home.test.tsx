import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import Home from "./Home";
import { ActivityDto, apiClient } from "../../services/apiClient";
import * as workoutOutbox from "../../services/workoutOutbox";
import { fakeAuth, TEST_PLAYER, withAuth } from "../../test/authTestUtils";
import { setWorkoutInProgress } from "../../hooks/useWorkoutInProgress";
import type { LiveRaid } from "../../data/liveRaid";

// Mardi 1er décembre 2026, midi : la semaine en cours commence le lundi 30 novembre.
const NOW = new Date(2026, 11, 1, 12, 0);

/** Espace insécable (U+00A0) avant l'unité et avant « % ». */
const NBSP = "\u00a0";

/** Défi collectif en cours, à compléter selon le test. */
function challenge(overrides: Partial<LiveRaid> = {}): LiveRaid {
  return {
    id: "bretagne",
    name: "Bretagne",
    scope: "regional",
    maxHealth: 100,
    currentHealth: 35,
    personalDamage: 0,
    status: "active",
    expiresAt: null,
    zone: null,
    ...overrides,
  };
}

function activity(overrides: Partial<ActivityDto> = {}): ActivityDto {
  return {
    id: "course-1",
    playerId: TEST_PLAYER.id,
    activityType: "run",
    startedAt: new Date(2026, 11, 1, 8, 0).toISOString(),
    endedAt: new Date(2026, 11, 1, 8, 30).toISOString(),
    durationSeconds: 1800,
    distanceMeters: 5000,
    elevationGainMeters: 20,
    coordinates: [
      [2.29, 49.89],
      [2.3, 49.9],
      [2.31, 49.89],
    ],
    createdAt: new Date(2026, 11, 1, 8, 31).toISOString(),
    ...overrides,
  };
}

function renderHome(username = TEST_PLAYER.username) {
  return render(
    withAuth(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Home />
      </IonReactRouter>,
      fakeAuth({ player: { ...TEST_PLAYER, username } }),
    ),
  );
}

describe("Accueil", () => {
  let getSummaries: ReturnType<typeof vi.spyOn>;
  let getActivities: ReturnType<typeof vi.spyOn>;
  let getLocal: ReturnType<typeof vi.spyOn>;
  let getPlayer: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(apiClient, "listRaids").mockResolvedValue([]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    getPlayer = vi
      .spyOn(apiClient, "getCurrentPlayer")
      .mockResolvedValue(TEST_PLAYER);
    getSummaries = vi
      .spyOn(apiClient, "getActivitySummaries")
      .mockResolvedValue([]);
    getActivities = vi
      .spyOn(apiClient, "getPlayerActivities")
      .mockResolvedValue([]);
    getLocal = vi
      .spyOn(workoutOutbox, "getLocalActivities")
      .mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setWorkoutInProgress(false);
    window.history.replaceState(null, "", "/");
  });

  it("« Démarrer une sortie » ouvre le choix du sport, ou la sortie déjà en cours", async () => {
    renderHome();
    await screen.findByText(/Aucune sortie pour l'instant/);
    fireEvent.click(screen.getByText("Démarrer une sortie"));
    expect(window.location.pathname).toBe("/enregistrer/sport");

    act(() => setWorkoutInProgress(true));
    fireEvent.click(screen.getByText("Démarrer une sortie"));
    expect(window.location.pathname).toBe("/enregistrer");
  });

  it("salue le joueur connecté par le prénom tiré de son pseudo", async () => {
    renderHome("mathieu_sueur");
    expect(screen.getByText("Bonjour Mathieu")).toBeInTheDocument();
    expect(screen.queryByText(/Alexis/)).not.toBeInTheDocument();
    expect(screen.getByText(/Prêt à bouger \?/i)).toBeInTheDocument();
    expect(screen.getByText(/Démarrer une sortie/i)).toBeInTheDocument();
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("affiche le vrai niveau du joueur, relu sur le serveur", async () => {
    // Connexion à 820 XP (niveau 1), puis 2 500 XP après des sorties : niveau 3.
    getPlayer.mockResolvedValue({ ...TEST_PLAYER, experience: 2500 });
    renderHome();
    expect(screen.getByText("Niv. 1")).toBeInTheDocument();
    expect(await screen.findByText("Niv. 3")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Niveau 3" })).toBeInTheDocument();
    expect(screen.queryByText(/N7/)).not.toBeInTheDocument();
  });

  it("garde le niveau du compte connecté si le serveur ne répond pas", async () => {
    getPlayer.mockRejectedValue(new Error("hors ligne"));
    renderHome();
    await screen.findByText(/Aucune sortie pour l'instant/);
    expect(screen.getByText("Niv. 1")).toBeInTheDocument();
  });

  it("affiche la semaine du compte, sorties hors ligne comprises", async () => {
    getSummaries.mockResolvedValue([activity()]);
    getLocal.mockResolvedValue([
      activity({
        id: "hors-ligne",
        pendingSync: true,
        startedAt: new Date(2026, 11, 1, 10, 0).toISOString(),
        distanceMeters: 3000,
        durationSeconds: 1200,
        elevationGainMeters: 5,
      }),
    ]);
    renderHome();

    const week = screen.getByRole("region", { name: "Cette semaine" });
    expect(await within(week).findByText("8 km")).toBeInTheDocument();
    expect(within(week).getByText("50 min")).toBeInTheDocument();
    expect(within(week).getByText("25 m")).toBeInTheDocument();

    const [from, to] = getSummaries.mock.calls[0] as [Date, Date];
    expect(from).toEqual(new Date(2026, 10, 30));
    expect(to).toEqual(new Date(2026, 11, 7));
  });

  it("montre la vraie dernière sortie : sport, points de progression, tracé, temps et vitesse", async () => {
    getActivities.mockResolvedValue([
      activity({
        id: "ancienne",
        startedAt: new Date(2026, 10, 28).toISOString(),
      }),
      // Points fixés par le serveur : 15 min de vélo × 2 × 0,75.
      activity({
        id: "velo",
        activityType: "bike",
        durationSeconds: 900,
        xpEarned: 23,
      }),
    ]);
    renderHome();

    const last = await screen.findByRole("link", { name: "Dernière sortie" });
    expect(last).toHaveAttribute("href", "/activites/velo?depuis=accueil");
    expect(
      within(last).getByText("Dernière sortie • Vélo"),
    ).toBeInTheDocument();
    // Pastille compacte : forme courte visible, forme longue pour les lecteurs d'écran.
    expect(within(last).getByText("+23 pts")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(within(last).getByText("+23 points de progression")).toHaveClass(
      "sq-visually-hidden",
    );
    // L'aria-label remplace le contenu du lien : la forme longue passe par sa description.
    expect(last).toHaveAccessibleDescription(`+23${NBSP}points de progression`);
    expect(within(last).queryByText(/XP/)).not.toBeInTheDocument();
    expect(within(last).getByText("Aujourd'hui · 08:00")).toBeInTheDocument();
    expect(
      within(last).getByRole("img", { name: /Tracé de la dernière sortie/ }),
    ).toBeInTheDocument();
    expect(within(last).getByText("5 km")).toBeInTheDocument();
    expect(within(last).getByText("15 min")).toBeInTheDocument();
    expect(within(last).getByText("20,0 km/h")).toBeInTheDocument();
    expect(within(last).getByText("Vitesse moy.")).toBeInTheDocument();
  });

  it("signale une dernière sortie pas encore envoyée", async () => {
    getLocal.mockResolvedValue([activity({ pendingSync: true })]);
    renderHome();
    const last = await screen.findByRole("link", { name: "Dernière sortie" });
    expect(within(last).getByText("En attente d'envoi")).toBeInTheDocument();
    // Aucun gain tant que le serveur n'a pas enregistré la sortie : pas de description.
    expect(last).not.toHaveAttribute("aria-describedby");
    expect(within(last).getByText(`6'00"/km`)).toBeInTheDocument();
    expect(within(last).getByText("Allure moy.")).toBeInTheDocument();
  });

  it("accueille un nouveau compte sans chiffres inventés", async () => {
    renderHome();
    expect(
      await screen.findByText(/Aucune sortie pour l'instant/),
    ).toBeInTheDocument();
    const week = screen.getByRole("region", { name: "Cette semaine" });
    expect(within(week).getByText("0 km")).toBeInTheDocument();
    expect(within(week).getByText("0 min")).toBeInTheDocument();
    expect(within(week).getByText("0 m")).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("region", { name: "Défi collectif en cours" }),
      ).getByText("Aucun défi collectif en cours"),
    ).toBeInTheDocument();
  });

  it("présente le coach sous le seul nom « Coach »", async () => {
    renderHome();
    const coach = screen.getByRole("button", { name: "Coach" });

    // Un seul « Coach » visible : ni pastille en double, ni ancien nom de guilde.
    expect(within(coach).getAllByText(/Coach/)).toHaveLength(1);
    expect(coach).toHaveTextContent("Bilan de progression hebdomadaire");
    expect(coach).not.toHaveTextContent(/Maître|Guilde|🧙/);
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("propose de réessayer quand la semaine ne peut pas être chargée", async () => {
    getSummaries.mockRejectedValueOnce(new Error("hors ligne"));
    renderHome();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger ta semaine.",
    );
    getSummaries.mockResolvedValue([activity()]);
    await userEvent.click(screen.getByText("Réessayer"));

    const week = screen.getByRole("region", { name: "Cette semaine" });
    expect(await within(week).findByText("5 km")).toBeInTheDocument();
  });

  it("affiche la progression collective du défi, sans charger les zones", async () => {
    vi.mocked(apiClient.listRaids).mockResolvedValue([challenge()]);
    renderHome();

    const card = screen.getByRole("region", {
      name: "Défi collectif en cours",
    });
    expect(
      await within(card).findByText("Défi collectif · Bretagne"),
    ).toBeInTheDocument();
    // 35 points restants sur 100 : 65 atteints ensemble, la barre se remplit.
    expect(within(card).getByText("65 / 100 points")).toBeInTheDocument();
    expect(within(card).getByText("65 %")).toBeInTheDocument();
    // Barre nommée d'après le défi, remplie dans la couleur d'un défi régional.
    const bar = within(card).getByRole("progressbar", {
      name: "Progression collective : Bretagne",
    });
    expect(bar).toHaveAttribute("aria-valuenow", "65");
    expect(bar).toHaveAttribute(
      "aria-valuetext",
      `65${NBSP}points sur 100 (65${NBSP}%)`,
    );
    expect(bar.firstElementChild).toHaveClass("sq-home-boss-fill--regional");
    expect(
      within(card).queryByText("Objectif collectif atteint"),
    ).not.toBeInTheDocument();
    expect(within(card).queryByText(/Boss|PV|[Rr]aid/)).not.toBeInTheDocument();
    expect(apiClient.listRaids).toHaveBeenCalledWith("active", false);

    vi.mocked(apiClient.listRaids).mockResolvedValue([
      challenge({ currentHealth: 20 }),
    ]);
    fireEvent(window, new Event(workoutOutbox.RAID_RECEIPT));
    expect(
      await within(card).findByText("80 / 100 points"),
    ).toBeInTheDocument();
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("met en avant le défi collectif national plutôt qu'une région de la liste", async () => {
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      challenge(),
      challenge({
        id: "france",
        name: "France",
        scope: "national",
        maxHealth: 2_500_000,
        currentHealth: 875_000,
      }),
    ]);
    renderHome();

    const card = screen.getByRole("region", {
      name: "Défi collectif en cours",
    });
    expect(
      await within(card).findByText("Défi collectif · France"),
    ).toBeInTheDocument();
    // Nombres formatés à la française (séparateur des milliers).
    expect(
      within(card).getByText("1 625 000 / 2 500 000 points"),
    ).toBeInTheDocument();
    expect(within(card).queryByText(/Bretagne/)).not.toBeInTheDocument();
    // Barre dorée du défi national, comme sur la carte de l'onglet Défis.
    expect(
      within(card).getByRole("progressbar", {
        name: "Progression collective : France",
      }).firstElementChild,
    ).toHaveClass("sq-home-boss-fill--national");

    fireEvent.click(within(card).getByText("Voir le défi"));
    expect(window.location.pathname).toBe("/defis");
    expect(window.location.hash).toBe("#raid-france");
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("garde en avant le défi national atteint, à 100 %, plutôt que les défis régionaux en cours", async () => {
    // La vue active de l'API garde un défi de cycle atteint jusqu'à son échéance,
    // derrière les défis en cours.
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      challenge({ id: "corse", name: "Corse" }),
      challenge(),
      challenge({
        id: "france",
        name: "France",
        scope: "national",
        maxHealth: 2_500_000,
        currentHealth: 0,
        status: "completed",
      }),
    ]);
    renderHome();

    const card = screen.getByRole("region", {
      name: "Défi collectif en cours",
    });
    expect(
      await within(card).findByText("Défi collectif · France"),
    ).toBeInTheDocument();
    expect(within(card).getByText("100 %")).toBeInTheDocument();
    expect(
      within(card).getByText("Objectif collectif atteint"),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole("progressbar", {
        name: "Progression collective : France",
      }),
    ).toHaveAttribute("aria-valuenow", "100");
    expect(within(card).queryByText(/Corse|Bretagne/)).not.toBeInTheDocument();

    fireEvent.click(within(card).getByText("Voir le défi"));
    expect(window.location.hash).toBe("#raid-france");
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("sans défi national, montre le premier défi collectif en cours", async () => {
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      challenge({ id: "normandie", name: "Normandie", status: "completed" }),
      challenge({ id: "alsace", name: "Alsace" }),
      challenge(),
    ]);
    renderHome();

    const card = screen.getByRole("region", {
      name: "Défi collectif en cours",
    });
    expect(
      await within(card).findByText("Défi collectif · Alsace"),
    ).toBeInTheDocument();
    await screen.findByText(/Aucune sortie pour l'instant/);
  });

  it("nomme la barre d'un événement sans nom « Progression collective », remplie en cyan", async () => {
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      challenge({ id: "evenement", name: "  ", scope: null }),
    ]);
    renderHome();

    const card = screen.getByRole("region", {
      name: "Défi collectif en cours",
    });
    expect(await within(card).findByText("Défi collectif")).toBeInTheDocument();
    expect(
      within(card).getByRole("progressbar", { name: "Progression collective" })
        .firstElementChild,
    ).toHaveClass("sq-home-boss-fill--event");
    await screen.findByText(/Aucune sortie pour l'instant/);
  });
});
