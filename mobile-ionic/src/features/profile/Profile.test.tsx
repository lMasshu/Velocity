import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import { useLocation, useNavigate } from "react-router-dom";
import Profile from "./Profile";
import { apiClient, ActivityDto } from "../../services/apiClient";
import * as workoutOutbox from "../../services/workoutOutbox";
import { fakeAuth, TEST_PLAYER, withAuth } from "../../test/authTestUtils";

const { importWatchWorkouts } = vi.hoisted(() => ({
  importWatchWorkouts: vi.fn(),
}));
vi.mock("../../services/watchSync", () => ({ importWatchWorkouts }));

const REAL_RUN: ActivityDto = {
  id: "real-act-1",
  playerId: TEST_PLAYER.id,
  activityType: "run",
  startedAt: "2026-11-17T08:00:00.000Z",
  endedAt: "2026-11-17T08:35:00.000Z",
  durationSeconds: 2100,
  distanceMeters: 6500,
  elevationGainMeters: 80,
  coordinates: [],
  createdAt: "2026-11-17T08:35:00.000Z",
};

function renderProfile(auth = fakeAuth()) {
  return render(
    <IonReactRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      {withAuth(<Profile />, auth)}
    </IonReactRouter>,
  );
}

function openTab(name: RegExp) {
  fireEvent.click(screen.getByRole("tab", { name }));
}

/** Compteur « Niveau » de l’en-tête du profil (chiffre au-dessus du libellé). */
function levelCounter(): HTMLElement | null {
  return screen.getByText("Niveau").closest(".sq-profile-counter");
}

/** Ouvre le fil des amis sans démonter le profil, comme le font les onglets Ionic. */
function FriendsFeedLink() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (
    <button type="button" onClick={() => navigate("/amis?onglet=activites")}>
      Fil des amis ({pathname}
      {search})
    </button>
  );
}

describe("Profile Page", () => {
  it("ouvre la modification du profil depuis le crayon", async () => {
    renderProfile();
    openTab(/Statistiques/);
    fireEvent.click(screen.getByRole("button", { name: "Modifier le profil" }));
    expect(
      await screen.findByText("Modifier le profil", { selector: "ion-title" }),
    ).toBeInTheDocument();
  });
  let getActivities: ReturnType<typeof vi.spyOn>;
  let getPlayer: ReturnType<typeof vi.spyOn>;
  let getSummaries: ReturnType<typeof vi.spyOn>;
  let getFriends: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(apiClient, "getFeaturedAchievements").mockResolvedValue([]);
    vi.spyOn(apiClient, "getAchievements").mockResolvedValue({
      achievements: [],
      longestRunMeters: 0,
    });
    importWatchWorkouts.mockReset();
    importWatchWorkouts.mockResolvedValue({
      state: "skipped",
      imported: 0,
      ignored: 0,
      failed: 0,
    });
    getActivities = vi
      .spyOn(apiClient, "getPlayerActivities")
      .mockResolvedValue([]);
    getPlayer = vi
      .spyOn(apiClient, "getCurrentPlayer")
      .mockResolvedValue(TEST_PLAYER);
    getSummaries = vi
      .spyOn(apiClient, "getActivitySummaries")
      .mockResolvedValue([]);
    getFriends = vi.spyOn(apiClient, "getFriends").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Une adresse laissée par un test ne doit pas choisir l'onglet du suivant.
    window.history.replaceState(null, "", "/");
  });

  it("affiche le refus et son motif dans l’historique sans promettre de points de progression", async () => {
    vi.spyOn(workoutOutbox, "getLocalActivities").mockResolvedValue([
      {
        ...REAL_RUN,
        pendingSync: false,
        syncRejection: "Le tracé GPS est incomplet.",
      },
    ]);
    renderProfile();
    openTab(/Activités/);

    const refusal = await screen.findByText("Synchronisation refusée");
    const card = refusal.closest("article");
    expect(card).toHaveTextContent("Le tracé GPS est incomplet.");
    // Ni gain en forme courte ou longue, ni ancien « XP ».
    expect(card).not.toHaveTextContent(
      /\bpts?\b|points? de progression|\bXP\b|En attente de synchronisation/,
    );
    expect(
      screen.getByRole("link", { name: /détail de la sortie/ }),
    ).not.toHaveAttribute("aria-describedby");
  });

  it("affiche le gain d'une sortie en forme courte, lu en toutes lettres", async () => {
    getActivities.mockResolvedValue([
      { ...REAL_RUN, xpEarned: 31 },
      {
        ...REAL_RUN,
        id: "real-act-2",
        activityType: "bike",
        startedAt: "2026-11-16T08:00:00.000Z",
        xpEarned: 12,
      },
    ]);
    renderProfile();
    openTab(/Activités/);

    const gain = await screen.findByText("+31 pts");
    expect(gain).toHaveAttribute("aria-hidden", "true");
    expect(gain.closest("article")).toHaveTextContent(
      "+31 points de progression",
    );
    expect(gain.closest("article")).not.toHaveTextContent(/\bXP\b/);
    expect(screen.getByText("Vos dernières sorties")).toBeInTheDocument();

    // L'aria-label remplace le contenu du lien : chaque sortie associe son propre
    // gain en toutes lettres par aria-describedby, jamais « pts ».
    expect(
      screen.getByRole("link", { name: /sortie « Course d'endurance »/ }),
    ).toHaveAccessibleDescription(/^\+31\spoints de progression$/);
    expect(
      screen.getByRole("link", { name: /sortie « Sortie vélo »/ }),
    ).toHaveAccessibleDescription(/^\+12\spoints de progression$/);
  });

  it("ouvre le détail d’une sortie depuis l’historique", async () => {
    getActivities.mockResolvedValue([REAL_RUN]);
    renderProfile();
    openTab(/Activités/);

    const link = await screen.findByRole("link", {
      name: /détail de la sortie « Course d'endurance »/i,
    });
    expect(link).toHaveAttribute("href", "/activites/real-act-1");
  });

  it("importe les séances de la montre du joueur connecté avant de relire l'historique", async () => {
    const calls: string[] = [];
    importWatchWorkouts.mockImplementation(async () => {
      calls.push("import");
      return { state: "synced", imported: 1, ignored: 0, failed: 0 };
    });
    getActivities.mockImplementation(async () => {
      calls.push("activities");
      return [];
    });

    renderProfile();

    await waitFor(() => expect(calls).toContain("activities"));
    expect(calls.indexOf("import")).toBeLessThan(calls.indexOf("activities"));
    expect(importWatchWorkouts).toHaveBeenCalledWith(TEST_PLAYER.id);
  });

  it("affiche quand même le profil si l'import de la montre échoue", async () => {
    importWatchWorkouts.mockRejectedValue(new Error("Health Connect absent"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    renderProfile();

    await waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        "Synchronisation de la montre impossible :",
        expect.any(Error),
      ),
    );
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it("affiche le sport pratiqué, ou un lien pour l'indiquer dans les Paramètres", async () => {
    const account = { ...TEST_PLAYER, practicedSport: "triathlon" as const };
    getPlayer.mockResolvedValue(account);
    const { unmount } = renderProfile(fakeAuth({ player: account }));
    expect(
      await screen.findByText("Sport pratiqué : Triathlon"),
    ).toBeInTheDocument();
    unmount();

    getPlayer.mockResolvedValue({ ...TEST_PLAYER, practicedSport: null });
    renderProfile(
      fakeAuth({ player: { ...TEST_PLAYER, practicedSport: null } }),
    );
    expect(
      await screen.findByText("Indiquer mon sport pratiqué"),
    ).toBeInTheDocument();
  });

  it("affiche le nom, l'e-mail, le niveau et les points de progression du compte connecté", async () => {
    const account = {
      ...TEST_PLAYER,
      username: "Compte_Inscrit",
      email: "inscrit@example.com",
    };
    getPlayer.mockResolvedValue(account);

    renderProfile(fakeAuth({ player: account }));

    expect(
      screen.getByRole("heading", { name: "Compte_Inscrit" }),
    ).toBeInTheDocument();
    expect(screen.getByText("inscrit@example.com")).toBeInTheDocument();
    // 820 points : niveau 1, 820 points sur les 1 000 du niveau. À l'écran la forme
    // courte, pour les lecteurs d'écran la forme longue.
    expect(screen.getByText("Points de progression")).toBeInTheDocument();
    expect(screen.getByText("820 / 1 000 pts")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText("820 points de progression sur 1 000")).toHaveClass(
      "sq-visually-hidden",
    );
    expect(screen.queryByText(/\bXP\b/)).not.toBeInTheDocument();
    expect(levelCounter()).toHaveTextContent(/^1\s*Niveau$/);
    expect(screen.queryByText(/Novice des Sentiers/i)).not.toBeInTheDocument();
    // Plus de bandeau « Se connecter » ni de déconnexion ici (elle est dans les Paramètres).
    expect(screen.queryByRole("button", { name: /se connecter/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /déconnecter/i })).toBeNull();
    await waitFor(() => expect(getPlayer).toHaveBeenCalled());
    expect(
      screen.getByRole("heading", { name: "Compte_Inscrit" }),
    ).toBeInTheDocument();
  });

  it("affiche l’équipe sur mon profil avec un lien vers l’onglet Équipes", async () => {
    getPlayer.mockResolvedValue({ ...TEST_PLAYER, teamName: "VelocityDev" });
    renderProfile(fakeAuth({ player: TEST_PLAYER }));

    expect(
      await screen.findByRole("link", { name: "Équipe : VelocityDev" }),
    ).toHaveAttribute("href", "/amis?onglet=equipes");
  });

  it("les sorties font monter le niveau : 7 000 points de progression donnent le niveau 8", async () => {
    const account = { ...TEST_PLAYER, level: 8, experience: 7000 };
    getPlayer.mockResolvedValue(account);

    renderProfile(fakeAuth({ player: account }));

    await waitFor(() =>
      expect(levelCounter()).toHaveTextContent(/^8\s*Niveau$/),
    );
    expect(screen.getByText("0 / 1 000 pts")).toBeInTheDocument();
    expect(screen.getByText("1 000 pts avant le niveau 9")).toBeInTheDocument();
    expect(
      screen.getByText("1 000 points de progression avant le niveau 9"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\brang\b/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", {
        name: "Progression vers le niveau suivant",
      }),
    ).toHaveAttribute("aria-valuenow", "0");
  });

  it("affiche le nombre d'amis enregistrés en base", async () => {
    const friend = {
      id: "f-1",
      username: "test",
      level: 8,
      experience: 7000,
      createdAt: "2026-11-17T00:00:00.000Z",
    };
    getFriends.mockResolvedValue([friend]);
    renderProfile();

    expect(await screen.findByRole("link", { name: "1 ami" })).toHaveAttribute(
      "href",
      "/amis",
    );
    expect(screen.queryByText(/compagnon/)).not.toBeInTheDocument();
  });

  it("ouvre directement l'historique en arrivant de l'enregistrement d'une sortie", async () => {
    // État de navigation posé par l'écran Enregistrer (react-router le range sous « usr »).
    window.history.replaceState(
      { usr: { profileTab: "activities" }, key: "apres-sortie", idx: 0 },
      "",
      "/profil",
    );
    renderProfile();

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Activités/ })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    window.history.replaceState(null, "", "/");
  });

  it("rouvre l'historique depuis « /profil?onglet=activites », au retour du détail d'une sortie", async () => {
    window.history.replaceState(null, "", "/profil?onglet=activites");
    renderProfile();

    expect(screen.getByRole("tab", { name: /Activités/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => expect(getSummaries).toHaveBeenCalled());
  });

  it("ignore le même paramètre sur une autre route (la page Profil reste montée)", async () => {
    window.history.replaceState(null, "", "/profil");
    render(
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {withAuth(
          <>
            <Profile />
            <FriendsFeedLink />
          </>,
        )}
      </IonReactRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Fil des amis/ }));

    // L'onglet Amis utilise aussi « ?onglet=activites » : le profil garde son onglet.
    expect(
      await screen.findByRole("button", {
        name: "Fil des amis (/amis?onglet=activites)",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Statistiques/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await waitFor(() => expect(getSummaries).toHaveBeenCalled());
  });

  it("organise le profil en trois onglets sous la fiche, Statistiques par défaut", async () => {
    renderProfile();
    expect(
      screen.getByRole("tablist", { name: "Sections du profil" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Statistiques/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tabpanel", { name: /Statistiques/ }),
    ).toHaveTextContent(/Distance par jour/);
    expect(screen.queryByText(/Historique des sorties/i)).toBeNull();
    expect(screen.queryByText(/Pionnier 10K/i)).toBeNull();

    openTab(/Activités/);
    expect(screen.getByText(/Historique des sorties/i)).toBeInTheDocument();
    expect(screen.queryByText(/Distance totale/i)).toBeNull();

    openTab(/Accomplissements/);
    expect(
      await screen.findByRole(
        "heading",
        { name: /Accomplissements & Trophées/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Historique des sorties/i)).toBeNull();
  });

  it("calcule les statistiques de la semaine en cours à partir des vraies sorties", async () => {
    const today = new Date();
    const thisWeekRun = {
      ...REAL_RUN,
      startedAt: today.toISOString(),
      distanceMeters: 6500,
      elevationGainMeters: 80,
    };
    getActivities.mockResolvedValue([thisWeekRun]);
    getSummaries.mockResolvedValue([thisWeekRun]);

    renderProfile();

    expect(
      await screen.findByRole("heading", { name: "Statistiques" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByText("Distance").closest(".sq-stat-metric"),
      ).toHaveTextContent("6,5km"),
    );
    expect(
      screen.getByText("Dénivelé").closest(".sq-stat-metric"),
    ).toHaveTextContent("80m D+");
    expect(screen.queryByText(/Quêtes réussies/i)).toBeNull();

    // La semaine en cours est demandée à l'API (lundi 00:00 → lundi suivant).
    const [from, to] = getSummaries.mock.calls[0] as [Date, Date];
    expect(from.getDay()).toBe(1);
    expect(from.getHours()).toBe(0);
    expect(to.getTime() - from.getTime()).toBeGreaterThanOrEqual(
      7 * 24 * 3600 * 1000 - 3600 * 1000, // changement d'heure
    );
  });

  it("recharge les statistiques quand on choisit le mois ou l'année", async () => {
    getActivities.mockResolvedValue([REAL_RUN]);

    renderProfile();
    await screen.findByRole("heading", { name: "Statistiques" });
    await waitFor(() => expect(getSummaries).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Année" }));

    await waitFor(() => expect(getSummaries).toHaveBeenCalledTimes(2));
    const [from, to] = getSummaries.mock.calls[1] as [Date, Date];
    expect([from.getMonth(), from.getDate()]).toEqual([0, 1]);
    expect(to.getFullYear()).toBe(from.getFullYear() + 1);
    expect(
      screen.getByRole("list", { name: "Distance par mois" }),
    ).toBeInTheDocument();
  });

  it("sans aucune sortie : vraies statistiques à zéro, historique vide", async () => {
    renderProfile();
    await waitFor(() => expect(getSummaries).toHaveBeenCalled());

    // Le compte n'a pas de sortie : on n'invente pas de chiffres.
    expect(
      await screen.findByRole(
        "heading",
        { name: "Statistiques" },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Aucune sortie sur cette période."),
    ).toBeInTheDocument();
    expect(screen.queryByText("218.4")).toBeNull();

    openTab(/Activités/);
    expect(
      await screen.findByText("Aucune sortie enregistrée pour l'instant."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Mode Démo/i)).toBeNull();
    expect(screen.queryByText(/Reconnaissance des Remparts/i)).toBeNull();
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
  });

  it("range les trophées par état, sport, puis rareté", async () => {
    const makeTrophy = (
      name: string,
      sport: string,
      rarity: string,
      status: "locked" | "claimed",
    ) => ({
      id: name,
      name,
      sport,
      rarity,
      status,
      description: name,
      progress: status === "locked" ? 3 : 10,
      target: 10,
      xpReward: 100,
      familyId: null,
    });
    vi.mocked(apiClient.getAchievements).mockResolvedValue({
      longestRunMeters: 0,
      achievements: [
        makeTrophy("Vélo obtenu", "bike", "common", "claimed"),
        makeTrophy("Course rare", "run", "rare", "claimed"),
        makeTrophy("Course verrouillée", "run", "common", "locked"),
        makeTrophy("Course commune", "run", "common", "claimed"),
      ],
    });
    renderProfile();
    openTab(/Accomplissements/);
    await screen.findByRole("heading", { name: "Course commune" });
    expect(
      screen.getAllByRole("heading").map((heading) => heading.textContent),
    ).toEqual(
      expect.arrayContaining(["Trophées débloqués", "Trophées verrouillés"]),
    );
    const cards = screen
      .getAllByRole("heading")
      .filter((heading) =>
        [
          "Course commune",
          "Course rare",
          "Vélo obtenu",
          "Course verrouillée",
        ].includes(heading.textContent ?? ""),
      );
    expect(cards.map((card) => card.textContent)).toEqual([
      "Course rare",
      "Course commune",
      "Vélo obtenu",
      "Course verrouillée",
    ]);
    expect(
      screen.getByRole("progressbar", {
        name: "Progression de Course verrouillée",
      }),
    ).toHaveAttribute("value", "3");
  });

  it("affiche le groupe Natation et la progression en mètres", async () => {
    vi.mocked(apiClient.getAchievements).mockResolvedValue({
      longestRunMeters: 0,
      achievements: [
        {
          id: "swim-400m",
          name: "Premières longueurs",
          sport: "swim",
          rarity: "common",
          status: "locked",
          description: "Nager 400 m en une séance.",
          unit: "meters",
          progress: 120,
          target: 400,
          xpReward: 100,
          familyId: "swim-distance",
        },
      ],
    });
    renderProfile();
    openTab(/Accomplissements/);
    expect(
      await screen.findByRole("heading", { name: "Natation" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/120 m \/ 400 m/)).toBeInTheDocument();
  });

  it("affiche la description du catalogue pour la première contribution collective", async () => {
    vi.mocked(apiClient.getAchievements).mockResolvedValue({
      longestRunMeters: 0,
      achievements: [
        {
          id: "first-raid-hit",
          name: "Première contribution collective",
          sport: null,
          rarity: "common",
          status: "claimed",
          description: "Contribuer à la progression d’un défi collectif.",
          progress: 1,
          target: 1,
          xpReward: 100,
          familyId: null,
        },
      ],
    });
    renderProfile();
    openTab(/Accomplissements/);

    const title = await screen.findByRole("heading", {
      name: "Première contribution collective",
    });
    const card = title.closest(".sq-badge-card");
    expect(card).toHaveTextContent(
      "Contribuer à la progression d’un défi collectif.",
    );
    expect(card).not.toHaveTextContent(/boss|dégâts|raid/i);
  });

  it("regroupe les paliers et permet de récupérer un bonus", async () => {
    const achievements = [
      {
        id: "first-run-5k",
        name: "5 km",
        rarity: "common",
        target: 5000,
        xpReward: 100,
      },
      {
        id: "first-run-10k",
        name: "10 km",
        rarity: "uncommon",
        target: 10000,
        xpReward: 150,
      },
    ].map((item) => ({
      ...item,
      familyId: "run-distance",
      description: "Distance en une course",
      status: "claimable" as const,
      progress: item.target,
    }));
    vi.mocked(apiClient.getAchievements).mockResolvedValue({
      achievements,
      longestRunMeters: 12000,
    });
    const claim = vi
      .spyOn(apiClient, "claimAchievement")
      .mockImplementation(async (id) => {
        vi.mocked(apiClient.getAchievements).mockResolvedValue({
          achievements: achievements.map((item) =>
            item.id === id ? { ...item, status: "claimed" } : item,
          ),
          longestRunMeters: 12000,
        });
      });
    renderProfile();
    openTab(/Accomplissements/);
    expect(
      await screen.findByRole("heading", {
        name: "Cap sur la distance",
      }),
    ).toBeInTheDocument();
    // Forme longue visible et nom accessible qui commence par ce texte (WCAG 2.5.3).
    const claimButton = screen.getByRole("button", {
      name: /^Récupérer 150\spoints de progression : 10 km$/,
    });
    expect(claimButton).toHaveTextContent(
      /^Récupérer 150 points de progression$/,
    );
    fireEvent.click(claimButton);
    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: /Récupérer 150\spoints de progression/,
        }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: /\bXP\b|\bpts\b/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Récompense récupérée")).not.toBeInTheDocument();
    expect(claim).toHaveBeenCalledWith("first-run-10k");
    expect(
      screen.getByText("Bonus des paliers précédents"),
    ).toBeInTheDocument();
  });

  it("affiche la sélection confirmée et permet de retirer un trophée", async () => {
    const trophy = {
      id: "first-activity",
      name: "Premier pas",
      rarity: null,
      description: "Enregistrer une activité.",
    };
    vi.mocked(apiClient.getAchievements).mockResolvedValue({
      longestRunMeters: 0,
      achievements: [
        {
          ...trophy,
          familyId: null,
          description: "Première sortie",
          progress: 1,
          target: 1,
          xpReward: 50,
          status: "claimable",
        },
      ],
    });
    const save = vi
      .spyOn(apiClient, "updateFeaturedAchievements")
      .mockResolvedValueOnce([trophy])
      .mockResolvedValueOnce([]);
    renderProfile();
    fireEvent.click(screen.getByRole("button", { name: "Modifier le profil" }));
    const first = await screen.findByRole(
      "button",
      { name: /Emplacement 1/ },
      { timeout: 5000 },
    );
    const second = screen.getByRole("button", { name: /Emplacement 2/ });
    fireEvent.click(first);
    const option = screen.getByRole("button", { name: "Premier pas Commune" });
    expect(option.querySelector(".sq-featured-rarity")).toHaveClass(
      "sq-trophy-common",
    );
    fireEvent.click(option);
    fireEvent.click(second);
    expect(
      screen.queryByRole("button", { name: "Premier pas Commune" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les trophées" }),
    );
    expect(
      await screen.findByRole("region", { name: "Trophées en vedette" }),
    ).toHaveTextContent(/Premier pas.*Enregistrer une activité/);
    expect(save).toHaveBeenNthCalledWith(1, ["first-activity"]);
    fireEvent.click(first);
    fireEvent.click(screen.getByRole("button", { name: "Aucun trophée" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer les trophées" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Trophées en vedette" }),
      ).toBeNull(),
    );
    expect(save).toHaveBeenNthCalledWith(2, []);
  });

  it("loads and displays real activities from the API when available", async () => {
    getActivities.mockResolvedValue([REAL_RUN]);

    renderProfile();

    openTab(/Activités/);
    expect(await screen.findByText(/Course d'endurance/i)).toBeInTheDocument();
    expect(screen.getByText(/6,5 km/i)).toBeInTheDocument();
    expect(screen.getByText(/1 réelle/i)).toBeInTheDocument();
  });

  it("affiche le tracé réel d'une sortie GPS, rien pour une sortie sans tracé", async () => {
    getActivities.mockResolvedValue([
      {
        ...REAL_RUN,
        id: "avec-trace",
        startedAt: "2026-11-17T08:00:00.000Z",
        coordinates: [
          [2.2958, 49.8941],
          [2.2961, 49.8952],
          [2.2975, 49.8958],
        ],
      },
      {
        ...REAL_RUN,
        id: "montre-sans-trace",
        startedAt: "2026-11-10T08:00:00.000Z",
        coordinates: [],
      },
    ]);

    renderProfile();
    openTab(/Activités/);

    const cards = await screen.findAllByRole("article");
    const withTrace = cards.filter((card) =>
      card.querySelector("svg[role='img'][aria-label^='Tracé de la sortie']"),
    );
    expect(withTrace).toHaveLength(1);
    expect(withTrace[0].querySelector("polyline")).not.toBeNull();
  });

  it("mélange téléphone et montres, la plus récente en haut, avec la provenance à côté de la date", async () => {
    getActivities.mockResolvedValue([
      // Ordre volontairement mélangé : l'affichage ne doit pas en dépendre.
      {
        ...REAL_RUN,
        id: "old-phone",
        startedAt: "2026-11-10T07:00:00.000Z",
      },
      {
        ...REAL_RUN,
        id: "garmin",
        activityType: "walk",
        startedAt: "2026-11-16T07:00:00.000Z",
        external: {
          source: "health-connect",
          id: "hc-1",
          deviceName: "Garmin Forerunner 255",
        },
      },
      {
        ...REAL_RUN,
        id: "new-phone",
        activityType: "bike",
        startedAt: "2026-11-17T18:00:00.000Z",
      },
      {
        ...REAL_RUN,
        id: "unknown-watch",
        activityType: "hike",
        startedAt: "2026-11-12T07:00:00.000Z",
        external: { source: "health-connect", id: "hc-2" },
      },
    ]);

    renderProfile();
    openTab(/Activités/);

    await screen.findByText(/4 réelles/i);
    const sources = screen
      .getAllByLabelText(/^Enregistrée via /)
      .map((el) => el.getAttribute("aria-label"));
    expect(sources).toEqual([
      "Enregistrée via Téléphone",
      "Enregistrée via Garmin Forerunner 255",
      "Enregistrée via Montre connectée",
      "Enregistrée via Téléphone",
    ]);
    const titles = screen
      .getAllByRole("heading", { level: 3 })
      .map((h) => h.textContent);
    expect(titles).toEqual([
      "Sortie vélo",
      "Marche active",
      "Sortie randonnée",
      "Course d'endurance",
    ]);
  });

  it("ne propose plus de basculer vers des données de démo", async () => {
    getActivities.mockResolvedValue([REAL_RUN]);

    renderProfile();
    openTab(/Activités/);

    expect(await screen.findByText(/Course d'endurance/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /voir démo/i })).toBeNull();
    expect(screen.queryByText(/Reconnaissance des Remparts/i)).toBeNull();
  });
});
