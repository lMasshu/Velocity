import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import Notifications from "./Notifications";
import {
  createNotificationReadState,
  NotificationApi,
  NotificationReadContext,
} from "../../data/notificationReadState";
import { ToastContext } from "../../hooks/useToasts";
import type {
  FollowNotificationDto,
  GameNotificationDto,
  NotificationDto,
} from "../../services/apiClient";

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const follow = (
  id: string,
  username: string,
  options: Partial<FollowNotificationDto> = {},
): FollowNotificationDto => ({
  id,
  type: "follow",
  createdAt: minutesAgo(5),
  read: false,
  followingBack: false,
  actor: { id: `p-${id}`, username, level: 3 },
  ...options,
});

function setup(notifications: NotificationDto[]) {
  const api = {
    getNotifications: vi.fn(async () => ({
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    })),
    setNotificationsRead: vi.fn(async () => 0),
    followPlayer: vi.fn(async () => undefined),
  } satisfies NotificationApi;
  const store = createNotificationReadState(api);
  const showToast = vi.fn(() => "toast-1");
  const utils = render(
    <ToastContext.Provider value={{ showToast, dismissToast: vi.fn() }}>
      <NotificationReadContext.Provider value={store}>
        <IonReactRouter
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Notifications />
        </IonReactRouter>
      </NotificationReadContext.Provider>
    </ToastContext.Provider>,
  );
  return { ...utils, api, store, showToast };
}

/**
 * Onglet de filtre dont le libellé est exactement `label`, suivi ou non du nombre
 * de non lues : « Défis du jour » ne doit pas trouver « Défis collectifs ».
 */
const tab = (label: string) =>
  screen.getByRole("tab", { name: new RegExp(`^${label}\\s*\\d*$`) });

describe("page Notifications", () => {
  afterEach(() => {
    // Une carte d'équipe ou de duel change l'URL : chaque test repart de la racine.
    window.history.replaceState(null, "", "/");
  });

  it("affiche les vraies notifications de suivi, plus aucune donnée de démo", async () => {
    setup([follow("n1", "mathieu_sueur")]);

    const card = await screen.findByText(
      "mathieu_sueur a commencé à te suivre.",
    );
    expect(card.closest("article")).toHaveClass("is-unread");
    expect(screen.getByText("Il y a 5 min")).toBeInTheDocument();
    expect(screen.queryByText(/Dragon de Somme/)).toBeNull();
    expect(screen.queryByText(/Lucas_Run/)).toBeNull();
  });

  it("n'affiche plus de note de travail en cours", async () => {
    setup([]);
    await screen.findByText(/Aucune notification pour le moment/);
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByText(/TODO/)).toBeNull();
  });

  it("message clair quand il n'y a aucune notification", async () => {
    setup([]);
    expect(
      await screen.findByText(
        "Aucune notification pour le moment. Les défis collectifs, défis du jour réussis, trophées, nouveaux abonnés, invitations d’équipe et duels s’afficheront ici.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(tab("Défis collectifs"));
    expect(
      screen.getByText(
        "Aucune notification dans la catégorie « Défis collectifs ».",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/raid|quête/i)).toBeNull();
  });

  it("« Suivre en retour » suit l'auteur, marque lu et confirme", async () => {
    const { api, showToast } = setup([follow("n1", "mathieu_sueur")]);

    const card = (await screen.findByText(/a commencé à te suivre/)).closest(
      "article",
    ) as HTMLElement;
    fireEvent.click(
      within(card).getByRole("button", { name: "Suivre en retour" }),
    );

    await waitFor(() => expect(api.followPlayer).toHaveBeenCalledWith("p-n1"));
    expect(api.setNotificationsRead).toHaveBeenCalledWith(["n1"], true);
    expect(
      await within(card).findByText("Vous vous suivez"),
    ).toBeInTheDocument();
    expect(card).toHaveClass("is-read");
    expect(showToast).toHaveBeenCalledWith({
      message: "Tu suis maintenant mathieu_sueur.",
    });
  });

  it("affiche « Vous vous suivez » quand je suis déjà l'auteur", async () => {
    setup([follow("n1", "test", { followingBack: true })]);
    expect(await screen.findByText("Vous vous suivez")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Suivre en retour" }),
    ).toBeNull();
  });

  it("un clic sur la carte la marque comme lue", async () => {
    const { api } = setup([follow("n1", "test")]);
    const card = (await screen.findByText(/a commencé à te suivre/)).closest(
      "article",
    ) as HTMLElement;

    fireEvent.click(card);

    expect(card).toHaveClass("is-read");
    expect(api.setNotificationsRead).toHaveBeenCalledWith(["n1"], true);
  });

  it("Entrée et Espace marquent aussi comme lu", async () => {
    setup([follow("n1", "a"), follow("n2", "b")]);
    const cards = (await screen.findAllByText(/a commencé à te suivre/)).map(
      (el) => el.closest("article") as HTMLElement,
    );

    fireEvent.keyDown(cards[0], { key: "Enter" });
    fireEvent.keyDown(cards[1], { key: " " });

    expect(cards[0]).toHaveClass("is-read");
    expect(cards[1]).toHaveClass("is-read");
  });

  it("« Tout lire » marque tout et propose d'annuler", async () => {
    const { api, showToast, container } = setup([
      follow("n1", "a"),
      follow("n2", "b", { createdAt: minutesAgo(90) }),
    ]);
    await screen.findAllByText(/a commencé à te suivre/);
    expect(container.querySelectorAll(".notif-dot")).toHaveLength(2);

    fireEvent.click(screen.getByText("Tout lire"));

    expect(container.querySelectorAll(".notif-dot")).toHaveLength(0);
    expect(api.setNotificationsRead).toHaveBeenCalledWith(undefined, true);
    expect(showToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Notifications marquées comme lues" }),
    );
  });

  it("les suivis sont rangés dans l'onglet Amis", async () => {
    setup([follow("n1", "test")]);
    await screen.findByText(/a commencé à te suivre/);

    fireEvent.click(tab("Défis collectifs"));
    expect(screen.queryByText(/a commencé à te suivre/)).toBeNull();

    fireEvent.click(tab("Amis"));
    expect(screen.getByText(/a commencé à te suivre/)).toBeInTheDocument();
  });

  const game = (
    notification: Omit<GameNotificationDto, "id" | "createdAt" | "read"> & {
      id: string;
    },
  ) =>
    ({
      createdAt: minutesAgo(5),
      read: false,
      ...notification,
    }) as GameNotificationDto;

  it("affiche les défis collectifs, défis du jour et trophées, chacun dans son onglet", async () => {
    setup([
      // Anciennes notifications : le nom de créature figé dans `bossName` n'est plus affiché.
      game({
        id: "r1",
        type: "raid_started",
        data: {
          raidId: "raid-1",
          bossName: "Dragon des forêts",
          national: true,
        },
      }),
      game({
        id: "r2",
        type: "raid_started",
        data: {
          raidId: "raid-2",
          bossName: "Gardien des marais",
          national: false,
        },
      }),
      game({
        id: "r3",
        type: "raid_defeated",
        data: { raidId: "raid-1", bossName: "Dragon des forêts", xp: 1500 },
      }),
      game({
        id: "q1",
        type: "quest_completed",
        data: {
          questId: "quest-1",
          xp: 120,
          trophies: [
            { id: "first-quest", name: "Premier défi du jour" },
            { id: "quest-streak-3", name: "Trois jours de suite" },
          ],
        },
      }),
      game({
        id: "a1",
        type: "achievement",
        data: { trophy: { id: "first-activity", name: "Premier pas" } },
      }),
      follow("f1", "test"),
    ]);

    expect(
      await screen.findByText("Un nouveau défi collectif national commence !"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Un nouveau défi collectif commence dans ta région !"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Objectif collectif atteint ! Tu gagnes 1 500 points de progression pour ta participation.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Réussi : +120 points de progression. Trophées débloqués : « Premier défi du jour », « Trois jours de suite » !",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Trophée débloqué : « Premier pas » ! Récupère ses points de progression dans ton profil.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Dragon|Gardien|raid|quête|XP/i)).toBeNull();

    expect(tab("Défis collectifs")).toHaveTextContent("3");
    expect(tab("Défis du jour")).toHaveTextContent("1");
    expect(tab("Succès")).toHaveTextContent("1");
    expect(tab("Amis")).toHaveTextContent("1");

    fireEvent.click(tab("Défis du jour"));
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(1);
    // L'étiquette nomme l'événement, le message ne la répète pas.
    expect(screen.getByText("Défi du jour")).toHaveClass("notif-tag");
    expect(screen.getByText(/^Réussi : /)).toHaveClass("notif-message");
    expect(screen.queryByText(/Défi du jour réussi/)).toBeNull();

    fireEvent.click(tab("Défis collectifs"));
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(3);
    expect(screen.getAllByText("Défi collectif")).toHaveLength(3);
    expect(
      screen.queryByRole("button", { name: "Suivre en retour" }),
    ).toBeNull();
  });

  it("un défi du jour sans trophée n'en mentionne aucun ; un type inconnu est ignoré", async () => {
    setup([
      game({
        id: "q1",
        type: "quest_completed",
        data: { questId: "quest-1", xp: 80, trophies: [] },
      }),
      {
        id: "x1",
        type: "inconnu",
        createdAt: minutesAgo(1),
        read: false,
      } as unknown as NotificationDto,
    ]);
    expect(
      await screen.findByText("Réussi : +80 points de progression."),
    ).toBeInTheDocument();
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(1);
  });

  describe("équipes et duels", () => {
    const TEAM_NOTIFICATIONS = [
      game({
        id: "t1",
        type: "team_invitation",
        data: { invitationId: "inv-1", teamName: "Club des Rapides" },
      }),
      game({
        id: "d1",
        type: "duel_received",
        data: { duelId: "duel-1", teamName: "Club des Rapides" },
      }),
      game({
        id: "d2",
        type: "duel_selected",
        data: { duelId: "duel-1", teamName: "Club des Rapides" },
      }),
      game({ id: "d3", type: "duel_closed", data: { duelId: "duel-1" } }),
    ];

    it("sont rangés dans l'onglet Amis, sous les étiquettes Équipe et Duel", async () => {
      setup([...TEAM_NOTIFICATIONS, follow("f1", "test")]);

      expect(
        await screen.findByText(
          "L’équipe « Club des Rapides » t’invite à la rejoindre.",
        ),
      ).toBeInTheDocument();
      expect(tab("Amis")).toHaveTextContent("5");
      expect(tab("Défis collectifs")).toHaveTextContent(/^Défis collectifs$/);

      fireEvent.click(tab("Amis"));
      expect(document.querySelectorAll("article.notif-card")).toHaveLength(5);
      expect(screen.getByText("Équipe")).toHaveClass("notif-tag");
      expect(screen.getAllByText("Duel")).toHaveLength(3);
      expect(
        screen.getByText(
          "L’équipe « Club des Rapides » propose un duel à ton équipe.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Tu fais partie de la sélection du duel contre l’équipe « Club des Rapides ». Confirme ta participation.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Un duel auquel tu as participé est terminé. Découvre le résultat.",
        ),
      ).toBeInTheDocument();
      // Seul le suivi propose « Suivre en retour ».
      expect(
        screen.getAllByRole("button", { name: "Suivre en retour" }),
      ).toHaveLength(1);

      fireEvent.click(tab("Défis collectifs"));
      expect(document.querySelectorAll("article.notif-card")).toHaveLength(0);
    });

    it("un clic sur une invitation la lit et ouvre l'onglet Équipes", async () => {
      const { api } = setup(TEAM_NOTIFICATIONS.slice(0, 1));
      const card = await screen.findByRole("link", {
        name: /L’équipe « Club des Rapides » t’invite à la rejoindre\./,
      });

      fireEvent.click(card);

      expect(card).toHaveClass("is-read");
      expect(api.setNotificationsRead).toHaveBeenCalledWith(["t1"], true);
      expect(window.location.pathname).toBe("/amis");
      expect(window.location.search).toBe("?onglet=equipes");
    });

    it.each([
      ["une proposition de duel", 1, /propose un duel à ton équipe/],
      ["une sélection", 2, /Confirme ta participation/],
      ["un duel terminé", 3, /Découvre le résultat/],
    ])(
      "Entrée sur %s la lit et ouvre la section Duels",
      async (_cas, index, message) => {
        const notification = TEAM_NOTIFICATIONS[index];
        const { api } = setup([notification]);
        const card = await screen.findByRole("link", { name: message });

        fireEvent.keyDown(card, { key: "Enter" });

        expect(card).toHaveClass("is-read");
        expect(api.setNotificationsRead).toHaveBeenCalledWith(
          [notification.id],
          true,
        );
        expect(window.location.pathname).toBe("/amis");
        expect(window.location.search).toBe("?onglet=equipes&section=duels");
      },
    );

    it("un clic sur un suivi le lit sans quitter la page", async () => {
      setup([follow("f1", "test")]);
      const card = await screen.findByRole("button", {
        name: /a commencé à te suivre/,
      });

      fireEvent.click(card);

      expect(card).toHaveClass("is-read");
      expect(window.location.pathname).toBe("/");
      expect(screen.queryByRole("link", { name: /suivre/ })).toBeNull();
    });
  });
});
