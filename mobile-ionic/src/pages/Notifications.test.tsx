import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import Notifications from "./Notifications";
import {
  createNotificationReadState,
  NotificationApi,
  NotificationReadContext,
} from "../data/notificationReadState";
import { ToastContext } from "../hooks/useToasts";
import type {
  FollowNotificationDto,
  GameNotificationDto,
  NotificationDto,
} from "../services/apiClient";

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

describe("page Notifications", () => {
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
      await screen.findByText(/Aucune notification pour le moment/),
    ).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole("tab", { name: /Raids/ }));
    expect(screen.queryByText(/a commencé à te suivre/)).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /Amis/ }));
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

  it("affiche les raids, quêtes et trophées, chacun dans son onglet", async () => {
    setup([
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
        data: { raidId: "raid-1", bossName: "Dragon des forêts", xp: 500 },
      }),
      game({
        id: "q1",
        type: "quest_completed",
        data: {
          questId: "quest-1",
          xp: 120,
          trophies: [
            { id: "first-quest", name: "Apprenti aventurier" },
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
      await screen.findByText(
        "Dragon des forêts est apparu : un nouveau raid national commence !",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Gardien des marais est apparu dans ta région : un nouveau raid commence !",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Dragon des forêts est vaincu ! Tu gagnes 500 XP pour ta participation.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Quête du jour terminée : +120 XP. Trophées débloqués : « Apprenti aventurier », « Trois jours de suite » !",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Trophée débloqué : « Premier pas » ! Récupère son XP dans ton profil.",
      ),
    ).toBeInTheDocument();

    const tab = (name: RegExp) => screen.getByRole("tab", { name });
    expect(tab(/Raids/)).toHaveTextContent("3");
    expect(tab(/Défis/)).toHaveTextContent("1");
    expect(tab(/Succès/)).toHaveTextContent("1");
    expect(tab(/Amis/)).toHaveTextContent("1");

    fireEvent.click(tab(/Défis/));
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(1);
    expect(screen.getByText(/Quête du jour terminée/)).toBeInTheDocument();
    expect(screen.getByText("Défi")).toBeInTheDocument();

    fireEvent.click(tab(/Raids/));
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(3);
    expect(
      screen.queryByRole("button", { name: "Suivre en retour" }),
    ).toBeNull();
  });

  it("une quête sans trophée n'en mentionne aucun ; un type inconnu est ignoré", async () => {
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
      await screen.findByText("Quête du jour terminée : +80 XP."),
    ).toBeInTheDocument();
    expect(document.querySelectorAll("article.notif-card")).toHaveLength(1);
  });
});
