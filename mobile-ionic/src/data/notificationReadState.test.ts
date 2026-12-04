import { describe, expect, it, vi } from "vitest";
import type {
  FollowNotificationDto,
  NotificationDto,
} from "../services/apiClient";
import {
  createNotificationReadState,
  NotificationApi,
  toAppNotification,
} from "./notificationReadState";

const dto = (
  id: string,
  read = false,
  actorId = `p-${id}`,
): FollowNotificationDto => ({
  id,
  type: "follow",
  createdAt: "2026-11-30T10:00:00.000Z",
  read,
  followingBack: false,
  actor: { id: actorId, username: `joueur_${id}`, level: 2 },
});

function fakeApi(notifications: NotificationDto[], unreadCount?: number) {
  const api = {
    getNotifications: vi.fn(async () => ({
      notifications,
      unreadCount: unreadCount ?? notifications.filter((n) => !n.read).length,
    })),
    setNotificationsRead: vi.fn(async () => 0),
    followPlayer: vi.fn(async () => undefined),
  } satisfies NotificationApi;
  return api;
}

describe("magasin de notifications", () => {
  it("charge les notifications et le total des non lues depuis l'API", async () => {
    const api = fakeApi([dto("a"), dto("b", true)], 5);
    const store = createNotificationReadState(api);
    expect(store.getSnapshot().loaded).toBe(false);

    await store.refresh();

    const snapshot = store.getSnapshot();
    expect(snapshot.loaded).toBe(true);
    expect(snapshot.unreadCount).toBe(5);
    expect(snapshot.notifications.map((n) => n.message)).toEqual([
      "joueur_a a commencé à te suivre.",
      "joueur_b a commencé à te suivre.",
    ]);
  });

  it("garde l'état actuel si l'API ne répond pas", async () => {
    const api = fakeApi([dto("a")]);
    const store = createNotificationReadState(api);
    await store.refresh();
    api.getNotifications.mockRejectedValueOnce(new Error("hors ligne"));

    await store.refresh();

    expect(store.getSnapshot().notifications).toHaveLength(1);
    expect(store.getSnapshot().unreadCount).toBe(1);
  });

  it("lire une notification met à jour l'écran tout de suite puis prévient l'API", async () => {
    const api = fakeApi([dto("a"), dto("b")]);
    const store = createNotificationReadState(api);
    await store.refresh();

    store.read("a");

    expect(store.getSnapshot().unreadCount).toBe(1);
    expect(store.getSnapshot().notifications[0].read).toBe(true);
    expect(api.setNotificationsRead).toHaveBeenCalledWith(["a"], true);
    store.read("a"); // déjà lue : pas de nouvel appel
    expect(api.setNotificationsRead).toHaveBeenCalledTimes(1);
  });

  it("« Annuler » ne rétablit que ses propres lectures", async () => {
    const api = fakeApi([dto("a"), dto("b")]);
    const store = createNotificationReadState(api);
    await store.refresh();

    const undo = store.readAll();
    expect(store.getSnapshot().unreadCount).toBe(0);
    expect(api.setNotificationsRead).toHaveBeenLastCalledWith(undefined, true);

    store.read("b"); // déjà lue par « tout lire » : sans effet
    undo();
    expect(store.getSnapshot().notifications.map((n) => n.read)).toEqual([
      false,
      false,
    ]);
    expect(api.setNotificationsRead).toHaveBeenLastCalledWith(
      ["a", "b"],
      false,
    );
    expect(store.getSnapshot().unreadCount).toBe(2);

    store.read("a");
    undo(); // un seul usage
    expect(store.getSnapshot().notifications[0].read).toBe(true);
  });

  it("une réponse arrivée après un clic ne l'écrase pas", async () => {
    const api = fakeApi([dto("a")]);
    const store = createNotificationReadState(api);
    await store.refresh();
    let answer: (
      value: Awaited<ReturnType<NotificationApi["getNotifications"]>>,
    ) => void = () => {};
    api.getNotifications.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );

    const pending = store.refresh();
    store.read("a");
    answer({ notifications: [dto("a")], unreadCount: 1 }); // état d'avant le clic
    await pending;

    expect(store.getSnapshot().notifications[0].read).toBe(true);
  });

  it("suivre en retour marque toutes les notifications de cet auteur", async () => {
    const api = fakeApi([dto("a", false, "p-lea"), dto("b", false, "p-hugo")]);
    const store = createNotificationReadState(api);
    await store.refresh();

    await store.followBack("p-lea");

    expect(api.followPlayer).toHaveBeenCalledWith("p-lea");
    expect(
      store.getSnapshot().notifications.map((n) => n.followingBack),
    ).toEqual([true, false]);
  });

  it("convertit la réponse de l'API", () => {
    expect(toAppNotification(dto("a", true))).toMatchObject({
      id: "a",
      type: "follow",
      read: true,
      createdAt: "2026-11-30T10:00:00.000Z",
      actor: { id: "p-a", username: "joueur_a" },
    });
  });

  it("convertit les événements de jeu sans auteur et écarte les notifications incomplètes", () => {
    const trophy: NotificationDto = {
      id: "t",
      type: "achievement",
      createdAt: "2026-11-30T10:00:00.000Z",
      read: false,
      data: { trophy: { id: "first-activity", name: "Premier pas" } },
    };
    const converted = toAppNotification(trophy);
    expect(converted).toMatchObject({ id: "t", type: "achievement" });
    expect(converted).not.toHaveProperty("actor");
    expect(
      toAppNotification({ ...trophy, data: {} } as unknown as NotificationDto),
    ).toBeNull();
  });
});
