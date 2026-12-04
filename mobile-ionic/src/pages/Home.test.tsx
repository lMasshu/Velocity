import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import Home from "./Home";
import { ActivityDto, apiClient } from "../services/apiClient";
import * as workoutOutbox from "../services/workoutOutbox";
import { fakeAuth, TEST_PLAYER, withAuth } from "../test/authTestUtils";
import { setWorkoutInProgress } from "../hooks/useWorkoutInProgress";

// Mardi 1er décembre 2026, midi : la semaine en cours commence le lundi 30 novembre.
const NOW = new Date(2026, 11, 1, 12, 0);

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

  it("montre la vraie dernière sortie : sport, XP, tracé, temps et vitesse", async () => {
    getActivities.mockResolvedValue([
      activity({
        id: "ancienne",
        startedAt: new Date(2026, 10, 28).toISOString(),
      }),
      // XP fixée par le serveur : 15 min de vélo × 2 × 0,75.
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
    expect(within(last).getByText("+23 XP")).toBeInTheDocument();
    expect(within(last).queryByText(/pts/)).not.toBeInTheDocument();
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

  it("affiche les vrais PV du raid sans charger les zones", async () => {
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      {
        id: "boss-1",
        name: "Dragon",
        maxHealth: 100,
        currentHealth: 35,
        personalDamage: 0,
        status: "active",
        expiresAt: null,
        zone: null,
      },
    ]);
    renderHome();
    expect(
      await screen.findByText(/Boss en cours.*Dragon/i),
    ).toBeInTheDocument();
    expect(screen.getByText("35 / 100 PV")).toBeInTheDocument();
    expect(screen.getByText("35 %")).toBeInTheDocument();
    expect(apiClient.listRaids).toHaveBeenCalledWith("active", false);
    const [boss] = await apiClient.listRaids("active", false);
    vi.mocked(apiClient.listRaids).mockResolvedValue([
      { ...boss, currentHealth: 20 },
    ]);
    fireEvent(window, new Event(workoutOutbox.RAID_RECEIPT));
    expect(await screen.findByText("20 / 100 PV")).toBeInTheDocument();
    await screen.findByText(/Aucune sortie pour l'instant/);
  });
});
