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
import type { NotificationDto } from "../services/apiClient";

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const follow = (
  id: string,
  username: string,
  options: Partial<NotificationDto> = {},
): NotificationDto => ({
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

  it("signale aux développeurs les types de notification restant à brancher", () => {
    setup([]);
    expect(screen.getByRole("note")).toHaveTextContent(
      /TODO : vérifier \/ mettre en place les notifications des défis, succès/,
    );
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
});
