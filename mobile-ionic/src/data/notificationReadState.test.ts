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

  it("une notification aux trophées abîmés ne fige ni la liste ni la pastille", async () => {
    // L'API renvoie le `payload` stocké tel quel : un trophée sans nom ne doit pas
    // faire échouer toute la réponse, qui porte aussi le total des non lues.
    const damaged = {
      id: "q",
      type: "quest_completed",
      createdAt: "2026-11-30T10:00:00.000Z",
      read: false,
      data: { questId: "defi-2", xp: 0, trophies: [null, 42, "x", {}] },
    } as unknown as NotificationDto;
    const store = createNotificationReadState(fakeApi([damaged, dto("a")]));

    await store.refresh();

    expect(store.getSnapshot().unreadCount).toBe(2);
    expect(store.getSnapshot().notifications.map((n) => n.message)).toEqual([
      "Réussi.",
      "joueur_a a commencé à te suivre.",
    ]);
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

describe("textes des notifications de défis et de trophées", () => {
  const CREATED_AT = "2026-11-30T10:00:00.000Z";
  /** Espace insécable (U+00A0) avant l'unité. */
  const NBSP = "\u00a0";
  /** Séparateur des milliers de `Intl.NumberFormat("fr-FR")` : espace fine insécable (U+202F). */
  const NNBSP = "\u202f";

  /** Texte affiché pour une notification de l'API, `null` si elle est écartée. */
  const message = (notification: Record<string, unknown>) =>
    toAppNotification({
      id: "n",
      createdAt: CREATED_AT,
      read: false,
      ...notification,
    } as unknown as NotificationDto)?.message ?? null;

  it("annonce un défi collectif sans nom de créature, même dans une ancienne notification", () => {
    expect(
      message({
        type: "raid_started",
        data: { raidId: "r", bossName: "La Vouivre de Loire", national: true },
      }),
    ).toBe("Un nouveau défi collectif national commence !");
    expect(
      message({
        type: "raid_started",
        data: { raidId: "r", bossName: "La Vouivre de Loire", national: false },
      }),
    ).toBe("Un nouveau défi collectif commence dans ta région !");
    // Le nom ne sert plus : son absence n'écarte plus la notification.
    expect(
      message({ type: "raid_started", data: { raidId: "r", national: true } }),
    ).toBe("Un nouveau défi collectif national commence !");
  });

  it("annonce l'objectif collectif atteint avec les points de progression gagnés", () => {
    expect(
      message({
        type: "raid_defeated",
        data: { raidId: "r", bossName: "Dragon des forêts", xp: 2500 },
      }),
    ).toBe(
      `Objectif collectif atteint ! Tu gagnes 2${NNBSP}500${NBSP}points de progression pour ta participation.`,
    );
    expect(
      message({ type: "raid_defeated", data: { raidId: "r", xp: 1 } }),
    ).toBe(
      `Objectif collectif atteint ! Tu gagnes 1${NBSP}point de progression pour ta participation.`,
    );
    expect(message({ type: "raid_defeated", data: { raidId: "r" } })).toBe(
      "Objectif collectif atteint !",
    );
  });

  it("annonce le défi du jour réussi, avec ou sans points de progression, sans répéter l'étiquette de la carte", () => {
    // L'étiquette « Défi du jour » de la carte nomme déjà l'événement.
    expect(
      message({
        type: "quest_completed",
        data: { questId: "q", xp: 50, trophies: [] },
      }),
    ).toBe(`Réussi : +50${NBSP}points de progression.`);
    expect(
      message({
        type: "quest_completed",
        data: { questId: "q", xp: 1, trophies: [] },
      }),
    ).toBe(`Réussi : +1${NBSP}point de progression.`);
    expect(
      message({
        type: "quest_completed",
        data: { questId: "q", xp: 0, trophies: [] },
      }),
    ).toBe("Réussi.");
    expect(
      message({
        type: "quest_completed",
        data: {
          questId: "q",
          xp: 0,
          trophies: [{ id: "first-quest", name: "Premier défi du jour" }],
        },
      }),
    ).toBe("Réussi. Trophée débloqué : « Premier défi du jour » !");
  });

  it("ne cite que les trophées nommés d'un défi du jour réussi", () => {
    // Un trophée stocké sans nom ne s'affiche jamais en « « undefined » ».
    expect(
      message({
        type: "quest_completed",
        data: {
          questId: "q",
          xp: 80,
          trophies: [
            null,
            42,
            "x",
            {},
            { id: "first-quest", name: "Premier défi du jour" },
          ],
        },
      }),
    ).toBe(
      `Réussi : +80${NBSP}points de progression. Trophée débloqué : « Premier défi du jour » !`,
    );
    // Une liste illisible compte comme une liste vide.
    expect(
      message({
        type: "quest_completed",
        data: { questId: "q", xp: 0, trophies: "x" },
      }),
    ).toBe("Réussi.");
  });

  it("invite à récupérer les points de progression d'un trophée", () => {
    expect(
      message({
        type: "achievement",
        data: { trophy: { id: "first-activity", name: "Premier pas" } },
      }),
    ).toBe(
      "Trophée débloqué : « Premier pas » ! Récupère ses points de progression dans ton profil.",
    );
  });

  it("garde à l'écart une notification de défi sans données", () => {
    expect(message({ type: "raid_started" })).toBeNull();
    expect(message({ type: "raid_defeated" })).toBeNull();
    expect(message({ type: "quest_completed" })).toBeNull();
  });
});

describe("textes des notifications d'équipes et de duels", () => {
  /** Texte affiché pour une notification de l'API, `null` si elle est écartée. */
  const message = (notification: Record<string, unknown>) =>
    toAppNotification({
      id: "n",
      createdAt: "2026-12-04T20:15:32.512Z",
      read: false,
      ...notification,
    } as unknown as NotificationDto)?.message ?? null;

  it("convertit l'exemple du contrat en événement sans auteur", () => {
    const invitation: NotificationDto = {
      id: "c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5",
      type: "team_invitation",
      createdAt: "2026-12-04T20:15:32.512Z",
      read: false,
      data: {
        invitationId: "3e5f7a9b-1c2d-4e3f-9a5b-6c7d8e9f0a1b",
        teamName: "Club des Rapides",
      },
    };

    expect(toAppNotification(invitation)).toEqual({
      id: "c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5",
      type: "team_invitation",
      message: "L’équipe « Club des Rapides » t’invite à la rejoindre.",
      createdAt: "2026-12-04T20:15:32.512Z",
      read: false,
    });
  });

  it("annonce un duel proposé à mon équipe en nommant l'équipe qui défie", () => {
    expect(
      message({
        type: "duel_received",
        data: { duelId: "d", teamName: "Club des Rapides" },
      }),
    ).toBe("L’équipe « Club des Rapides » propose un duel à ton équipe.");
  });

  it("demande de confirmer une sélection en nommant l'équipe adverse", () => {
    expect(
      message({
        type: "duel_selected",
        data: { duelId: "d", teamName: "Les Foulées" },
      }),
    ).toBe(
      "Tu fais partie de la sélection du duel contre l’équipe « Les Foulées ». Confirme ta participation.",
    );
  });

  it("annonce la fin d'un duel sans en dévoiler le résultat", () => {
    const closed =
      "Un duel auquel tu as participé est terminé. Découvre le résultat.";
    expect(message({ type: "duel_closed", data: { duelId: "d" } })).toBe(
      closed,
    );
    expect(message({ type: "duel_closed" })).toBe(closed);
  });

  it("retire les espaces autour du nom de l'équipe", () => {
    expect(
      message({
        type: "team_invitation",
        data: { invitationId: "i", teamName: "  Club des Rapides " },
      }),
    ).toBe("L’équipe « Club des Rapides » t’invite à la rejoindre.");
  });

  it.each([
    ["team_invitation", "Une équipe t’invite à la rejoindre."],
    ["duel_received", "Une équipe propose un duel à ton équipe."],
    [
      "duel_selected",
      "Tu fais partie de la sélection d’un duel. Confirme ta participation.",
    ],
  ])(
    "garde %s sans nom d'équipe lisible, avec un texte générique",
    (type, generic) => {
      const unreadable: unknown[] = [
        undefined,
        null,
        "Club des Rapides",
        {},
        { teamName: 42 },
        { teamName: null },
        { teamName: "   " },
      ];

      for (const data of unreadable) {
        expect(message({ type, data })).toBe(generic);
      }
    },
  );
});

describe("texte d'une récompense débloquée", () => {
  /** Texte affiché pour une notification de l'API, `null` si elle est écartée. */
  const message = (notification: Record<string, unknown>) =>
    toAppNotification({
      id: "n",
      createdAt: "2026-12-09T10:00:00.000Z",
      read: false,
      ...notification,
    } as unknown as NotificationDto)?.message ?? null;

  it("nomme le cadre et renvoie vers l'apparence", () => {
    expect(
      message({
        type: "reward_unlocked",
        data: { reward: { id: "frame-level-5", name: "Cadre niveau 5" } },
      }),
    ).toBe(
      "Récompense débloquée : « Cadre niveau 5 » ! Équipe-la dans les paramètres d’apparence.",
    );
  });

  it("écarte une notification sans nom de récompense", () => {
    expect(message({ type: "reward_unlocked" })).toBeNull();
    expect(
      message({ type: "reward_unlocked", data: { reward: { id: "x" } } }),
    ).toBeNull();
  });
});
