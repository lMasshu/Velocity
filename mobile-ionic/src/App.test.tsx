import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { apiClient, ApiError } from "./services/apiClient";
import { RAID_RECEIPT } from "./services/workoutOutbox";
import type { RaidReceipt } from "./data/liveRaid";
import { TEST_PLAYER } from "./test/authTestUtils";

const TOKEN_KEY = "stride_session_token";
// Démarrage complet de l'appli : sous la charge de toute la suite, il dépasse parfois
// la seconde d'attente par défaut.
const APP_BOOT = { timeout: 10_000 };

describe("App (connexion obligatoire)", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, "", "/parametres");
    // Aucun appel réseau réel : une API locale démarrée répondrait 401 au faux jeton
    // et effacerait la session. Les appels non simulés échouent comme hors ligne.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Réseau indisponible (test)")),
    );
    vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
    vi.spyOn(apiClient, "listRaids").mockResolvedValue([]);
    vi.spyOn(apiClient, "getUnreadMessageCount").mockResolvedValue(0);
    vi.spyOn(apiClient, "getStravaConnection").mockResolvedValue({
      available: false,
      athleteId: null,
    });
    vi.spyOn(apiClient, "getCoachSettings").mockResolvedValue({
      coachEnabled: false,
      coachGoalText: null,
      coachRaceDate: null,
    });
    vi.spyOn(apiClient, "getNotifications").mockResolvedValue({
      notifications: [],
      unreadCount: 0,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    apiClient.setAuthToken(undefined);
  });

  it("affiche la page de connexion sans session, sans barre d'onglets", async () => {
    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Se connecter" }, APP_BOOT),
    ).toBeInTheDocument();
    expect(container.querySelector("ion-tab-bar")).toBeNull();
  });

  it("restaure la session enregistrée et ouvre l'appli (Paramètres, onglets masqués)", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    const getPlayer = vi
      .spyOn(apiClient, "getCurrentPlayer")
      .mockResolvedValue(TEST_PLAYER);

    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Paramètres" }, APP_BOOT),
    ).toBeInTheDocument();
    expect(container.querySelector("ion-tab-bar")).toHaveClass(
      "sq-tab-bar-hidden",
    );
    expect(getPlayer).toHaveBeenCalled();
  });

  it("garde les onglets masqués après l’ouverture puis la fermeture du clavier", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: "Paramètres" }, APP_BOOT);
    const tabBar = container.querySelector("ion-tab-bar");
    const classesBefore = Array.from(tabBar?.classList ?? []);

    // Événements du clavier natif (Capacitor), qu’écoute ion-tab-bar : il se masque lui-même
    // pendant la saisie, puis retire sa propre classe à la fermeture du clavier.
    act(() => {
      window.dispatchEvent(new Event("keyboardWillShow"));
    });
    await waitFor(() => expect(tabBar).toHaveAttribute("aria-hidden", "true"));
    act(() => {
      window.dispatchEvent(new Event("keyboardWillHide"));
    });
    await waitFor(() => expect(tabBar).not.toHaveAttribute("aria-hidden"));

    expect(Array.from(tabBar?.classList ?? [])).toEqual(
      expect.arrayContaining(classesBefore),
    );
    expect(tabBar).toHaveClass("sq-tab-bar-hidden");
  });

  it("ouvre les réglages d’apparence depuis le menu des paramètres", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const { container } = render(<App />);

    const appearance = await screen.findByRole(
      "link",
      { name: /Apparence/ },
      APP_BOOT,
    );
    expect(
      screen.queryByRole("radiogroup", { name: "Palette de couleurs" }),
    ).not.toBeInTheDocument();
    fireEvent.click(appearance);

    expect(
      await screen.findByRole(
        "radiogroup",
        { name: "Palette de couleurs" },
        APP_BOOT,
      ),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/parametres/apparence");
    expect(container.querySelector("ion-tab-bar")).toHaveClass(
      "sq-tab-bar-hidden",
    );
  });

  it("affiche l’échec Strava après un retour OAuth vers l’ancienne adresse", async () => {
    window.history.replaceState({}, "", "/parametres?strava=failed");
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    vi.mocked(apiClient.getStravaConnection).mockResolvedValue({
      available: true,
      athleteId: null,
    });
    render(<App />);

    expect(
      await screen.findByText(
        "La connexion Strava n’a pas abouti.",
        {},
        APP_BOOT,
      ),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/parametres/applications");
  });

  it("ouvre le détail de la sortie d'un ami, onglets masqués", async () => {
    const friendId = "22222222-2222-4222-8222-222222222222";
    const activityId = "33333333-3333-4333-8333-333333333333";
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    window.history.replaceState(
      {},
      "",
      `/amis/${friendId}/activites/${activityId}`,
    );
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const getFriendActivity = vi
      .spyOn(apiClient, "getFriendActivity")
      .mockResolvedValue({
        player: {
          id: friendId,
          username: "Léa",
          level: 7,
          experience: 4200,
          createdAt: "2026-01-01T00:00:00.000Z",
          avatarUrl: null,
        },
        activity: {
          id: activityId,
          activityType: "bike",
          startedAt: "2026-11-17T08:00:00Z",
          endedAt: "2026-11-17T08:30:00Z",
          durationSeconds: 1800,
          distanceMeters: 10000,
          elevationGainMeters: 40,
          elapsedSeconds: 1800,
          origin: "phone",
          deviceName: null,
          xpEarned: null,
          series: [],
        },
      });

    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Vélo" }, APP_BOOT),
    ).toBeInTheDocument();
    expect(getFriendActivity).toHaveBeenCalledWith(
      friendId,
      activityId,
      expect.any(AbortSignal),
    );
    expect(container.querySelector("ion-tab-bar")).toHaveClass(
      "sq-tab-bar-hidden",
    );
  });

  it("ouvre le nouveau message, onglets masqués", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    window.history.replaceState({}, "", "/messages/groupes/nouveau");
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const getMutualFriends = vi
      .spyOn(apiClient, "getMutualFriends")
      .mockResolvedValue([]);

    const { container } = render(<App />);

    expect(
      await screen.findByRole(
        "heading",
        { name: "Aucun ami réciproque" },
        APP_BOOT,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Nouveau message")).toBeInTheDocument();
    expect(getMutualFriends).toHaveBeenCalled();
    expect(container.querySelector("ion-tab-bar")).toHaveClass(
      "sq-tab-bar-hidden",
    );
  });

  it("ouvre la discussion d'un groupe plutôt que le nouveau message, onglets masqués", async () => {
    const groupId = "44444444-4444-4444-8444-444444444444";
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    window.history.replaceState({}, "", `/messages/groupes/${groupId}`);
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const getMutualFriends = vi.spyOn(apiClient, "getMutualFriends");

    const { container } = render(<App />);

    expect(
      await screen.findByRole(
        "button",
        { name: "Retour aux groupes" },
        APP_BOOT,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Groupe")).toBeInTheDocument();
    expect(screen.queryByText("Nouveau message")).toBeNull();
    expect(getMutualFriends).not.toHaveBeenCalled();
    expect(container.querySelector("ion-tab-bar")).toHaveClass(
      "sq-tab-bar-hidden",
    );
  });

  it("ouvre l'Accueil après la connexion, même depuis une autre page", async () => {
    vi.spyOn(apiClient, "login").mockResolvedValue({
      token: "jeton-neuf",
      player: TEST_PLAYER,
    });
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: "Se connecter" }, APP_BOOT);

    fireEvent.change(screen.getByLabelText("E-mail"), {
      target: { value: "lucas@stridequest.dev" },
    });
    fireEvent.change(screen.getByLabelText("Mot de passe"), {
      target: { value: "stride-demo-2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(
      () => expect(window.location.pathname).toBe("/accueil"),
      APP_BOOT,
    );
    await waitFor(() =>
      expect(container.querySelector("ion-tab-bar")).not.toHaveClass(
        "sq-tab-bar-hidden",
      ),
    );
    expect(screen.queryByRole("heading", { name: "Paramètres" })).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("jeton-neuf");
  });

  it("rappelle le défi du jour et annonce les points confirmés après un défi collectif", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-valide");
    vi.spyOn(apiClient, "getCurrentPlayer").mockResolvedValue(TEST_PLAYER);
    render(<App />);
    await screen.findByRole("heading", { name: "Paramètres" }, APP_BOOT);

    // Aucun défi du jour réussi aujourd'hui : la pastille de l'onglet Défis le rappelle.
    expect(
      await screen.findByRole("img", { name: "Défi du jour à réaliser" }),
    ).toBeInTheDocument();

    /** Reçu d'une sortie dont les points sont arrivés après la fin du défi collectif. */
    const sendReceipt = (late: number[], expiredContribution = false) =>
      act(() => {
        window.dispatchEvent(
          new CustomEvent<RaidReceipt>(RAID_RECEIPT, {
            detail: {
              recordingId: "sortie-1",
              targetRaidId: null,
              expiredContribution,
              contributions: late.map((confirmedDamage, index) => ({
                raidId: `defi-${index}`,
                confirmedDamage,
                appliedDamage: 0,
                raidAlreadyEnded: true,
              })),
            },
          }),
        );
      });

    sendReceipt([1], true);
    expect(
      await screen.findByText(
        "Le délai de synchronisation est dépassé pour cette contribution au défi collectif.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Le défi collectif est terminé. 1 point confirmé a été ajouté à ta contribution.",
      ),
    ).toBeInTheDocument();

    sendReceipt([1000, 500]);
    expect(
      await screen.findByText(
        "Le défi collectif est terminé. 1 500 points confirmés ont été ajoutés à ta contribution.",
      ),
    ).toBeInTheDocument();
    for (const toast of document.querySelectorAll(".sq-toast")) {
      expect(toast).not.toHaveTextContent(/raid|dégâts/i);
    }
  });

  it("efface une session expirée et revient à la connexion", async () => {
    localStorage.setItem(TOKEN_KEY, "jeton-expire");
    vi.spyOn(apiClient, "getCurrentPlayer").mockRejectedValue(
      new ApiError("Authentification requise", 401),
    );

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Se connecter" }, APP_BOOT),
    ).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
