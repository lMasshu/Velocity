import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, toPrivateMessage } from "./apiClient";

/* Messages 1 à 1 : réponses, modification et suppression (contrat de la PR 3). */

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
const PEER = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";
const ME = "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d";
const MESSAGES_PATH = `/api/friends/${PEER}/messages`;

const LEGACY_MESSAGE = {
  id: "m-1",
  senderId: PEER,
  text: "Sortie samedi ?",
  createdAt: "2026-12-11T09:00:00.000Z",
};
const REPLY = {
  id: "m-2",
  senderId: ME,
  text: "Oui, au parc !",
  createdAt: "2026-12-11T09:01:00.000Z",
  editedAt: "2026-12-11T09:03:00.000Z",
  deleted: false,
  replyTo: {
    id: "m-1",
    senderId: PEER,
    text: "Sortie samedi ?",
    deleted: false,
  },
};
const DELETED = {
  id: "m-3",
  senderId: ME,
  text: "Message supprimé",
  createdAt: "2026-12-11T09:02:00.000Z",
  editedAt: null,
  deleted: true,
  replyTo: null,
};

describe("analyse d’un message 1 à 1", () => {
  it("lit un message d’une API antérieure sans les nouveaux champs", () => {
    expect(toPrivateMessage(LEGACY_MESSAGE)).toEqual({
      ...LEGACY_MESSAGE,
      editedAt: null,
      deleted: false,
      replyTo: null,
    });
  });

  it("lit une réponse modifiée et un message supprimé", () => {
    expect(toPrivateMessage(REPLY)).toEqual(REPLY);
    expect(toPrivateMessage(DELETED)).toEqual(DELETED);
  });

  it("ne garde pas le texte d’une citation supprimée", () => {
    expect(
      toPrivateMessage({
        ...REPLY,
        replyTo: { ...REPLY.replyTo, deleted: true, text: "fuite" },
      })?.replyTo,
    ).toEqual({ id: "m-1", senderId: PEER, text: null, deleted: true });
  });

  it.each<[string, Record<string, unknown>]>([
    ["une date de modification illisible", { editedAt: "hier" }],
    ["une date de modification numérique", { editedAt: 12 }],
    ["une suppression qui n’est pas booléenne", { deleted: "oui" }],
    ["une citation qui n’est pas un objet", { replyTo: "m-1" }],
    [
      "une citation sans auteur",
      { replyTo: { id: "m-1", text: "x", deleted: false } },
    ],
    [
      "une citation au texte numérique",
      { replyTo: { id: "m-1", senderId: PEER, text: 3, deleted: false } },
    ],
    [
      "une citation sans état de suppression",
      { replyTo: { id: "m-1", senderId: PEER, text: "x" } },
    ],
  ])("refuse %s", (_, change) => {
    expect(toPrivateMessage({ ...REPLY, ...change })).toBeNull();
  });
});

describe("ApiClient : réponses, modification et suppression 1 à 1", () => {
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

  const request = (index = 0) => {
    const [url, init] = fetchMock.mock.calls[index];
    return { url, init };
  };

  it("lit un historique mêlant messages anciens, réponses et suppressions", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        messages: [LEGACY_MESSAGE, REPLY, DELETED],
        nextCursor: null,
      }),
    );

    const page = await client.getPrivateMessages(PEER);
    expect(page.messages.map((message) => message.deleted)).toEqual([
      false,
      false,
      true,
    ]);
    expect(page.messages[1].replyTo?.id).toBe("m-1");
  });

  it("refuse toute la page si un message a un champ nouveau illisible", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        messages: [LEGACY_MESSAGE, { ...REPLY, deleted: 1 }],
        nextCursor: null,
      }),
    );

    await expect(client.getPrivateMessages(PEER)).rejects.toThrow(
      "Historique de conversation invalide.",
    );
  });

  it("lit le dernier message supprimé de la boîte de réception", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        conversations: [
          {
            peer: { id: PEER, username: "Lea" },
            lastMessage: DELETED,
            unreadCount: 0,
          },
        ],
        nextCursor: null,
      }),
    );

    const inbox = await client.getMessageInbox();
    expect(inbox.conversations[0].lastMessage).toEqual(DELETED);
  });

  it("envoie la cible d’une réponse, et rien de plus hors réponse", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, { message: REPLY }));

    await client.sendPrivateMessage(PEER, {
      clientMessageId: "c-1",
      text: "Oui, au parc !",
      replyToId: "m-1",
    });
    await client.sendPrivateMessage(PEER, {
      clientMessageId: "c-2",
      text: "Et dimanche ?",
    });

    expect(request(0).url).toBe(`${API}${MESSAGES_PATH}`);
    expect(JSON.parse(request(0).init.body)).toEqual({
      clientMessageId: "c-1",
      text: "Oui, au parc !",
      replyToId: "m-1",
    });
    expect(JSON.parse(request(1).init.body)).toEqual({
      clientMessageId: "c-2",
      text: "Et dimanche ?",
    });
  });

  it("modifie un message par PATCH et renvoie le message enregistré", async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValue(jsonResponse(200, { message: REPLY }));

    expect(
      await client.editPrivateMessage(
        PEER,
        "m-2",
        "Oui, au parc !",
        controller.signal,
      ),
    ).toEqual(REPLY);
    const { url, init } = request();
    expect(url).toBe(`${API}${MESSAGES_PATH}/m-2`);
    expect(init).toMatchObject({
      method: "PATCH",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer jwt",
      },
    });
    expect(JSON.parse(init.body)).toEqual({ text: "Oui, au parc !" });
  });

  it("refuse une modification qui renvoie un autre message", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { message: { ...REPLY, id: "m-9" } }),
    );

    await expect(client.editPrivateMessage(PEER, "m-2", "x")).rejects.toThrow(
      "Message invalide.",
    );
  });

  it("transmet le code d’un refus de modification", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, {
        error: "Le délai de 15 minutes pour modifier ce message est passé.",
        code: "EDIT_WINDOW_CLOSED",
      }),
    );

    const failure = client.editPrivateMessage(PEER, "m-2", "x");
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({
      status: 409,
      code: "EDIT_WINDOW_CLOSED",
    });
  });

  it("supprime un message par DELETE sans corps ni lecture de réponse", async () => {
    fetchMock.mockResolvedValue(emptyResponse());

    await client.deletePrivateMessage(PEER, "m 2");
    expect(request()).toEqual({
      url: `${API}${MESSAGES_PATH}/m%202`,
      init: { method: "DELETE", headers: { Authorization: "Bearer jwt" } },
    });
  });
});
