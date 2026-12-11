import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "./apiClient";
import { GROUP_CHAT_API_ERRORS } from "./groupChatsDto";

/* Méthodes des discussions de groupe (docs/api-reference.md, « Discussions de groupe »). */

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** Réponse `204` : le client ne doit pas lire de corps. */
function emptyResponse() {
  return {
    ok: true,
    status: 204,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  };
}

const API = "http://test-api:3000";
const AUTH_ONLY = { Authorization: "Bearer jwt" };
const JSON_HEADERS = {
  "Content-Type": "application/json",
  Authorization: "Bearer jwt",
};

const GROUP_ID = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";
const GROUP_PATH = `/api/group-chats/${GROUP_ID}`;

const LEA_REF = {
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  avatarUrl:
    "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000",
  equippedFrame: null,
};
const MAX_REF = {
  id: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
  username: "Max",
  avatarUrl: null,
  equippedFrame: null,
};
const HUGO_REF = {
  id: "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d",
  username: "Hugo",
  avatarUrl: null,
  equippedFrame: null,
};

// Joueur complet : `toTeamPlayer` ne recopie le cadre que s'il est renseigné.
const HUGO = {
  id: HUGO_REF.id,
  username: HUGO_REF.username,
  avatarUrl: HUGO_REF.avatarUrl,
  level: 5,
  experience: 4120,
  createdAt: "2026-10-02T17:40:00.000Z",
  practicedSport: null,
  accountVisibility: "public",
};
// Joueur complet : `toTeamPlayer` ne recopie le cadre que s'il est renseigné.
const LEA = {
  id: LEA_REF.id,
  username: LEA_REF.username,
  avatarUrl: LEA_REF.avatarUrl,
  level: 8,
  experience: 7250,
  createdAt: "2026-09-14T08:12:45.000Z",
  practicedSport: "run",
  accountVisibility: "public",
};

const MEMBER_ADDED = {
  id: "4b6d8f0a-2c4e-4a6b-8d0f-1a3c5e7a9b2d",
  type: "member_added",
  sender: LEA_REF,
  target: MAX_REF,
  text: null,
  createdAt: "2026-12-05T07:45:12.880Z",
};
const MAX_TEXT = {
  id: "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
  type: "text",
  sender: MAX_REF,
  target: null,
  text: "Je serai là.",
  createdAt: "2026-12-06T08:14:02.716Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};
const HUGO_TEXT = {
  id: "0b2d4f6a-8c0e-4a2c-9e4a-6c8e0a2c4e6a",
  type: "text",
  sender: HUGO_REF,
  target: null,
  text: "J’arrive avec Zoe.",
  createdAt: "2026-12-06T08:20:45.118Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};

const SUMMARY = {
  id: GROUP_ID,
  name: "Sortie du dimanche matin",
  memberCount: 4,
  members: [LEA_REF, MAX_REF],
  lastMessage: MAX_TEXT,
  unreadCount: 2,
};

const DETAILS = {
  id: GROUP_ID,
  name: "Sortie du dimanche",
  createdAt: "2026-12-04T18:02:11.204Z",
  members: [
    { player: LEA, joinedAt: "2026-12-04T18:02:11.204Z", isMe: true },
    { player: HUGO, joinedAt: "2026-12-04T18:02:11.204Z", isMe: false },
  ],
};

describe("ApiClient : discussions de groupe", () => {
  let client: ApiClient;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = new ApiClient(API);
    client.setAuthToken("jwt");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Adresse et options de la n-ième requête envoyée. */
  const request = (index = 0) => {
    const [url, init] = fetchMock.mock.calls[index];
    return { url, init };
  };

  describe("amis réciproques et groupes", () => {
    it("lit les amis réciproques sans les entrées illisibles", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          friends: [
            { ...HUGO, following: true },
            { ...LEA, accountVisibility: "friends" },
            LEA,
          ],
        }),
      );

      expect(await client.getMutualFriends(controller.signal)).toEqual([
        HUGO,
        LEA,
      ]);
      expect(request()).toEqual({
        url: `${API}/api/friends/mutual`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });
    });

    it("refuse une liste d'amis illisible", async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { players: [HUGO] }));

      await expect(client.getMutualFriends()).rejects.toThrow(
        "Liste d’amis invalide.",
      );
    });

    it("liste mes groupes dans l'ordre de l'API, sans les entrées illisibles", async () => {
      const quiet = {
        ...SUMMARY,
        id: "7e1f3a5c-9b2d-4e6f-8a0c-1d3e5f7a9b0c",
        name: "Club du jeudi",
        lastMessage: null,
        unreadCount: 0,
      };
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          groups: [SUMMARY, { ...SUMMARY, memberCount: 0 }, quiet],
        }),
      );

      expect(await client.getGroupChats()).toEqual([SUMMARY, quiet]);
      expect(request()).toEqual({
        url: `${API}/api/group-chats`,
        init: { method: "GET", headers: AUTH_ONLY },
      });
    });

    it("refuse une liste de groupes illisible", async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { groups: SUMMARY }));

      await expect(client.getGroupChats()).rejects.toThrow(
        "Liste des groupes invalide.",
      );
    });

    it("crée un groupe sans transmettre de champ hors contrat", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(jsonResponse(201, { group: DETAILS }));
      const form = {
        clientGroupId: "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
        name: "Sortie du dimanche",
        memberIds: [HUGO.id, MAX_REF.id],
        draft: true,
      };

      expect(await client.createGroupChat(form, controller.signal)).toEqual(
        DETAILS,
      );
      const { url, init } = request();
      expect(url).toBe(`${API}/api/group-chats`);
      expect(init).toMatchObject({
        method: "POST",
        headers: JSON_HEADERS,
        signal: controller.signal,
      });
      expect(JSON.parse(init.body)).toEqual({
        clientGroupId: "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
        name: "Sortie du dimanche",
        memberIds: [HUGO.id, MAX_REF.id],
      });
    });

    it("refuse une création dont la réponse est illisible", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(201, { group: { ...DETAILS, members: "Lea" } }),
      );

      await expect(
        client.createGroupChat({
          clientGroupId: "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
          name: "Sortie du dimanche",
          memberIds: [HUGO.id, MAX_REF.id],
        }),
      ).rejects.toThrow("Réponse de groupe invalide.");
    });

    it("transmet un refus de création avec le message exact de l'API", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(409, { error: GROUP_CHAT_API_ERRORS.creationConflict }),
      );

      await expect(
        client.createGroupChat({
          clientGroupId: "c2a7e9f1-4b3d-4e8a-b6c5-1d0f9e8a7b65",
          name: "Autre nom",
          memberIds: [HUGO.id, MAX_REF.id],
        }),
      ).rejects.toEqual(
        new ApiError(GROUP_CHAT_API_ERRORS.creationConflict, 409),
      );
    });

    it("lit le détail d'un groupe, identifiant demandé en majuscules compris", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(jsonResponse(200, { group: DETAILS }));

      expect(
        await client.getGroupChat(GROUP_ID.toUpperCase(), controller.signal),
      ).toEqual(DETAILS);
      expect(request()).toEqual({
        url: `${API}/api/group-chats/${GROUP_ID.toUpperCase()}`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });
    });

    it("refuse le détail d'un autre groupe", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          group: { ...DETAILS, id: "11111111-1111-4111-8111-111111111111" },
        }),
      );

      await expect(client.getGroupChat(GROUP_ID)).rejects.toThrow(
        "Réponse de groupe invalide.",
      );
    });

    it("transmet le 404 d'une discussion introuvable", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(404, { error: GROUP_CHAT_API_ERRORS.groupNotFound }),
      );

      await expect(client.getGroupChat(GROUP_ID)).rejects.toEqual(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
    });

    it("renomme le groupe (204)", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(emptyResponse());

      await expect(
        client.renameGroupChat(
          GROUP_ID,
          "Sortie du dimanche matin",
          controller.signal,
        ),
      ).resolves.toBeUndefined();
      const { url, init } = request();
      expect(url).toBe(`${API}${GROUP_PATH}/name`);
      expect(init).toMatchObject({
        method: "PUT",
        headers: JSON_HEADERS,
        signal: controller.signal,
      });
      expect(JSON.parse(init.body)).toEqual({
        name: "Sortie du dimanche matin",
      });
    });

    it("ajoute des amis (204)", async () => {
      fetchMock.mockResolvedValue(emptyResponse());

      await expect(
        client.addGroupChatMembers(GROUP_ID, [MAX_REF.id]),
      ).resolves.toBeUndefined();
      const { url, init } = request();
      expect(url).toBe(`${API}${GROUP_PATH}/members`);
      expect(init).toMatchObject({ method: "POST", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ playerIds: [MAX_REF.id] });
    });

    it("transmet le refus d'un ajout dans un groupe complet", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(409, { error: GROUP_CHAT_API_ERRORS.groupFull }),
      );

      await expect(
        client.addGroupChatMembers(GROUP_ID, [MAX_REF.id]),
      ).rejects.toEqual(new ApiError(GROUP_CHAT_API_ERRORS.groupFull, 409));
    });

    it("quitte le groupe sans corps ni Content-Type (204)", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(emptyResponse());

      await expect(
        client.leaveGroupChat(GROUP_ID, controller.signal),
      ).resolves.toBeUndefined();
      expect(request()).toEqual({
        url: `${API}${GROUP_PATH}/members/me`,
        init: {
          method: "DELETE",
          signal: controller.signal,
          headers: AUTH_ONLY,
        },
      });
    });

    it("signale un départ déjà fait par le 404 de l'API", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(404, { error: GROUP_CHAT_API_ERRORS.groupNotFound }),
      );

      await expect(client.leaveGroupChat(GROUP_ID)).rejects.toEqual(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
    });

    it("encode l'identifiant du groupe dans l'adresse", async () => {
      fetchMock.mockResolvedValue(emptyResponse());

      await client.markGroupChatRead("../groupe 1", MAX_TEXT.id);

      expect(request().url).toBe(
        `${API}/api/group-chats/..%2Fgroupe%201/read-state`,
      );
    });
  });

  describe("messages", () => {
    it("lit la page la plus récente, puis celle qui précède son repère", async () => {
      const controller = new AbortController();
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(200, {
            messages: [MEMBER_ADDED, MAX_TEXT],
            nextCursor: MEMBER_ADDED.id,
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, { messages: [], nextCursor: null }),
        );

      expect(
        await client.getGroupChatMessages(
          GROUP_ID,
          undefined,
          controller.signal,
        ),
      ).toEqual({
        messages: [MEMBER_ADDED, MAX_TEXT],
        nextCursor: MEMBER_ADDED.id,
      });
      expect(request(0)).toEqual({
        url: `${API}${GROUP_PATH}/messages`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });

      expect(
        await client.getGroupChatMessages(GROUP_ID, MEMBER_ADDED.id),
      ).toEqual({ messages: [], nextCursor: null });
      expect(request(1).url).toBe(
        `${API}${GROUP_PATH}/messages?before=${MEMBER_ADDED.id}`,
      );
    });

    it("garde l'ordre de l'API et écarte un message d'un type inconnu", async () => {
      const earlier = { ...HUGO_TEXT, createdAt: "2026-12-06T08:14:02.700Z" };
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          messages: [
            MAX_TEXT,
            { ...MEMBER_ADDED, type: "member_promoted" },
            earlier,
          ],
          nextCursor: null,
        }),
      );

      expect(await client.getGroupChatMessages(GROUP_ID)).toEqual({
        messages: [MAX_TEXT, earlier],
        nextCursor: null,
      });
    });

    it("refuse un historique illisible", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { messages: [MAX_TEXT], nextCursor: 4 }),
      );

      await expect(client.getGroupChatMessages(GROUP_ID)).rejects.toThrow(
        "Historique de groupe invalide.",
      );
    });

    it("envoie l'identifiant d'envoi et le texte, et seulement eux", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(jsonResponse(201, { message: HUGO_TEXT }));
      const pending = {
        clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
        text: "J’arrive avec Zoe.",
        groupId: GROUP_ID,
        attempts: 2,
      };

      expect(
        await client.sendGroupChatMessage(GROUP_ID, pending, controller.signal),
      ).toEqual(HUGO_TEXT);
      const { url, init } = request();
      expect(url).toBe(`${API}${GROUP_PATH}/messages`);
      expect(init).toMatchObject({
        method: "POST",
        headers: JSON_HEADERS,
        signal: controller.signal,
      });
      expect(JSON.parse(init.body)).toEqual({
        clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
        text: "J’arrive avec Zoe.",
      });
    });

    it.each<[string, unknown]>([
      ["un événement", { message: MEMBER_ADDED }],
      ["un message illisible", { message: { ...HUGO_TEXT, text: null } }],
      ["une réponse sans message", {}],
    ])(
      "refuse la réponse d'un envoi qui contient %s",
      async (_cas, response) => {
        fetchMock.mockResolvedValue(jsonResponse(201, response));

        await expect(
          client.sendGroupChatMessage(GROUP_ID, {
            clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
            text: "J’arrive avec Zoe.",
          }),
        ).rejects.toThrow("Message de groupe invalide.");
      },
    );

    it("transmet le conflit d'un envoi et le refus du limiteur de débit", async () => {
      const message = {
        clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
        text: "Autre texte",
      };
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(409, { error: GROUP_CHAT_API_ERRORS.messageConflict }),
        )
        .mockResolvedValueOnce(
          jsonResponse(429, {
            statusCode: 429,
            error: "Too Many Requests",
            message: "Rate limit exceeded, retry in 1 minute",
          }),
        );

      await expect(
        client.sendGroupChatMessage(GROUP_ID, message),
      ).rejects.toEqual(
        new ApiError(GROUP_CHAT_API_ERRORS.messageConflict, 409),
      );
      await expect(
        client.sendGroupChatMessage(GROUP_ID, message),
      ).rejects.toMatchObject({ name: "ApiError", status: 429 });
    });

    it("place le repère de lecture (204)", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(emptyResponse());

      await expect(
        client.markGroupChatRead(GROUP_ID, MAX_TEXT.id, controller.signal),
      ).resolves.toBeUndefined();
      const { url, init } = request();
      expect(url).toBe(`${API}${GROUP_PATH}/read-state`);
      expect(init).toMatchObject({
        method: "PUT",
        headers: JSON_HEADERS,
        signal: controller.signal,
      });
      expect(JSON.parse(init.body)).toEqual({ through: MAX_TEXT.id });
    });

    it("transmet le 404 d'un repère inconnu, que l'écran ignore", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(404, { error: GROUP_CHAT_API_ERRORS.messageNotFound }),
      );

      await expect(
        client.markGroupChatRead(GROUP_ID, MAX_TEXT.id),
      ).rejects.toEqual(
        new ApiError(GROUP_CHAT_API_ERRORS.messageNotFound, 404),
      );
    });
  });

  describe("non-lus", () => {
    it("additionne les non-lus 1 à 1 et de groupe pour la pastille", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(
        jsonResponse(200, { unreadCount: 1, groupUnreadCount: 2 }),
      );

      expect(await client.getUnreadMessageCount(controller.signal)).toBe(3);
      expect(request()).toEqual({
        url: `${API}/api/messages/unread-count`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });
    });

    it("compte les seuls non-lus 1 à 1 face à une API antérieure aux groupes", async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { unreadCount: 4 }));

      expect(await client.getUnreadMessageCount()).toBe(4);
    });

    it.each<[string, unknown]>([
      [
        "un compteur de groupe en texte",
        { unreadCount: 1, groupUnreadCount: "2" },
      ],
      [
        "un compteur de groupe négatif",
        { unreadCount: 1, groupUnreadCount: -1 },
      ],
      ["sans compteur 1 à 1", { groupUnreadCount: 2 }],
    ])(
      "refuse une réponse avec %s, sans changer la pastille",
      async (_cas, body) => {
        fetchMock.mockResolvedValue(jsonResponse(200, body));

        await expect(client.getUnreadMessageCount()).rejects.toThrow(
          "Compteur de messages invalide.",
        );
      },
    );

    it("donne les deux compteurs séparés pour les onglets de l'écran Messages", async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(200, { unreadCount: 1, groupUnreadCount: 2 }),
        )
        .mockResolvedValueOnce(jsonResponse(200, { unreadCount: 5 }));

      expect(await client.getUnreadMessageCounts()).toEqual({
        unreadCount: 1,
        groupUnreadCount: 2,
      });
      expect(await client.getUnreadMessageCounts()).toEqual({
        unreadCount: 5,
        groupUnreadCount: 0,
      });
    });
  });

  describe("réponses, modification et suppression", () => {
    const EDITED = {
      ...HUGO_TEXT,
      text: "J’arrive avec Zoe et Max.",
      editedAt: "2026-12-06T08:22:00.000Z",
    };

    it("envoie la cible d’une réponse", async () => {
      fetchMock.mockResolvedValue(jsonResponse(201, { message: HUGO_TEXT }));

      await client.sendGroupChatMessage(GROUP_ID, {
        clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
        text: "J’arrive avec Zoe.",
        replyToId: MAX_TEXT.id,
      });
      expect(JSON.parse(request().init.body)).toEqual({
        clientMessageId: "f1e2d3c4-b5a6-4978-8a9b-0c1d2e3f4a5b",
        text: "J’arrive avec Zoe.",
        replyToId: MAX_TEXT.id,
      });
    });

    it("modifie un message par PATCH et renvoie le message enregistré", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValue(jsonResponse(200, { message: EDITED }));

      expect(
        await client.editGroupChatMessage(
          GROUP_ID,
          HUGO_TEXT.id,
          EDITED.text,
          controller.signal,
        ),
      ).toEqual(EDITED);
      const { url, init } = request();
      expect(url).toBe(`${API}${GROUP_PATH}/messages/${HUGO_TEXT.id}`);
      expect(init).toMatchObject({
        method: "PATCH",
        headers: JSON_HEADERS,
        signal: controller.signal,
      });
      expect(JSON.parse(init.body)).toEqual({ text: EDITED.text });
    });

    it.each<[string, unknown]>([
      ["un autre message", { message: { ...EDITED, id: MAX_TEXT.id } }],
      ["un événement", { message: MEMBER_ADDED }],
    ])("refuse une modification qui renvoie %s", async (_, body) => {
      fetchMock.mockResolvedValue(jsonResponse(200, body));

      await expect(
        client.editGroupChatMessage(GROUP_ID, HUGO_TEXT.id, "x"),
      ).rejects.toThrow("Message de groupe invalide.");
    });

    it("transmet le code d’un refus propre au message", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(404, {
          error: "Message introuvable.",
          code: "MESSAGE_NOT_FOUND",
        }),
      );

      await expect(
        client.deleteGroupChatMessage(GROUP_ID, HUGO_TEXT.id),
      ).rejects.toEqual(
        new ApiError("Message introuvable.", 404, "MESSAGE_NOT_FOUND"),
      );
    });

    it("supprime un message par DELETE, sans corps", async () => {
      fetchMock.mockResolvedValue(emptyResponse());

      await client.deleteGroupChatMessage(GROUP_ID, HUGO_TEXT.id);
      expect(request()).toEqual({
        url: `${API}${GROUP_PATH}/messages/${HUGO_TEXT.id}`,
        init: { method: "DELETE", headers: AUTH_ONLY },
      });
    });
  });
});
