import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "./apiClient";
import { MESSAGE_STREAM_SILENCE_MS } from "./api/messages";
import {
  MessageSignalReader,
  toMessageSignal,
  type MessageSignal,
} from "./messageSignals";

const PEER = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";
const GROUP = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";
const PLAYER = "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d";

describe("toMessageSignal", () => {
  it("accepte les cinq signaux du contrat", () => {
    expect(toMessageSignal({ type: "conversation", peerId: PEER })).toEqual({
      type: "conversation",
      peerId: PEER,
    });
    expect(toMessageSignal({ type: "group", groupId: GROUP })).toEqual({
      type: "group",
      groupId: GROUP,
    });
    expect(toMessageSignal({ type: "groups" })).toEqual({ type: "groups" });
    expect(toMessageSignal({ type: "typing", peerId: PEER })).toEqual({
      type: "typing",
      peerId: PEER,
    });
    expect(
      toMessageSignal({ type: "typing", groupId: GROUP, playerId: PLAYER }),
    ).toEqual({ type: "typing", groupId: GROUP, playerId: PLAYER });
  });

  it.each([
    null,
    "conversation",
    [],
    { type: "raids" },
    { type: "conversation" },
    { type: "conversation", peerId: "pas-un-uuid" },
    { type: "conversation", peerId: 42 },
    { type: "conversation", peerId: PEER, text: "Coucou" },
    { type: "groups", groupId: GROUP },
    { type: "group", groupId: GROUP, playerId: PLAYER },
    { type: "typing", groupId: GROUP },
    { type: "typing", peerId: PEER, playerId: PLAYER },
    { type: "typing", groupId: GROUP, playerId: "../x" },
  ])("ignore un signal invalide : %j", (value) => {
    expect(toMessageSignal(value)).toBeNull();
  });
});

describe("MessageSignalReader", () => {
  it("lit les événements complets et ignore les commentaires", () => {
    const reader = new MessageSignalReader();
    expect(
      reader.push(
        `: connecté\n\ndata: {"type":"groups"}\n\n: ping\n\ndata: {"type":"conversation","peerId":"${PEER}"}\n\n`,
      ),
    ).toEqual([{ type: "groups" }, { type: "conversation", peerId: PEER }]);
  });

  it("garde un événement coupé entre deux lectures", () => {
    const reader = new MessageSignalReader();
    expect(reader.push('data: {"type":"gro')).toEqual([]);
    expect(reader.push('ups"}\n')).toEqual([]);
    expect(reader.push("\ndata: ")).toEqual([{ type: "groups" }]);
    expect(reader.push(`{"type":"group","groupId":"${GROUP}"}\n\n`)).toEqual([
      { type: "group", groupId: GROUP },
    ]);
  });

  it("accepte les fins de ligne CRLF, même coupées entre deux lectures", () => {
    const reader = new MessageSignalReader();
    expect(reader.push('data: {"type":"groups"}\r')).toEqual([]);
    expect(reader.push("\n\r\n")).toEqual([{ type: "groups" }]);
  });

  it("repère le commentaire « : renouvellement », même coupé entre deux lectures", () => {
    const reader = new MessageSignalReader();
    reader.push(": ping\n\n");
    expect(reader.renewalAnnounced).toBe(false);
    reader.push(": renouvel");
    expect(reader.renewalAnnounced).toBe(false);
    reader.push("lement\n\n");
    expect(reader.renewalAnnounced).toBe(true);
  });

  it("ignore un JSON illisible ou un signal inconnu sans perdre les suivants", () => {
    const reader = new MessageSignalReader();
    expect(
      reader.push(
        'data: {"type":\n\ndata: {"type":"raids"}\n\nevent: x\n\ndata: {"type":"groups"}\n\n',
      ),
    ).toEqual([{ type: "groups" }]);
  });
});

describe("ApiClient.watchMessageEvents", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
  }

  it("ouvre le flux avec le jeton et transmet chaque signal valide", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: streamOf([
        ": connecté\n\n",
        `data: {"type":"typing","peerId":"${PEER}"}`,
        "\n\ndata: invalide\n\n",
      ]),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new ApiClient("http://test-api:3000");
    client.setAuthToken("jwt");
    const onOpen = vi.fn();
    const received: MessageSignal[] = [];

    const end = await client.watchMessageEvents(new AbortController().signal, {
      onOpen,
      onSignal: (signal) => received.push(signal),
    });

    expect(end).toBe("closed");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test-api:3000/api/messages/events",
      expect.objectContaining({
        headers: { Accept: "text/event-stream", Authorization: "Bearer jwt" },
      }),
    );
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(received).toEqual([{ type: "typing", peerId: PEER }]);
  });

  it("signale une fin annoncée par « : renouvellement »", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        body: streamOf([": connecté\n\n", ": renouvellement\n\n"]),
      })),
    );
    const client = new ApiClient("http://test-api:3000");
    client.setAuthToken("jwt");

    await expect(
      client.watchMessageEvents(new AbortController().signal, {
        onOpen: vi.fn(),
        onSignal: vi.fn(),
      }),
    ).resolves.toBe("renewal");
  });

  it("abandonne un flux muet depuis 45 s et ferme sa connexion", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn();
      const encoder = new TextEncoder();
      // Flux ouvert puis plus rien : connexion à moitié ouverte.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(": connecté\n\n"));
        },
        cancel,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true, status: 200, body })),
      );
      const client = new ApiClient("http://test-api:3000");
      client.setAuthToken("jwt");

      const watching = client.watchMessageEvents(new AbortController().signal, {
        onOpen: vi.fn(),
        onSignal: vi.fn(),
      });
      const outcome = watching.then(
        () => "résolu",
        (error: unknown) => error,
      );

      await vi.advanceTimersByTimeAsync(MESSAGE_STREAM_SILENCE_MS - 1);
      expect(cancel).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(await outcome).toEqual(new Error("Flux de messagerie muet."));
      expect(cancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejette un refus du serveur sans ouvrir le flux", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 429,
        json: async () => ({ error: "Trop de flux." }),
      })),
    );
    const client = new ApiClient("http://test-api:3000");
    client.setAuthToken("jwt");
    const onOpen = vi.fn();

    const refusal = client.watchMessageEvents(new AbortController().signal, {
      onOpen,
      onSignal: vi.fn(),
    });

    await expect(refusal).rejects.toBeInstanceOf(ApiError);
    await expect(refusal).rejects.toMatchObject({ status: 429 });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("envoie « en train d’écrire » en 1 à 1 et en groupe", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 204,
      json: async () => undefined,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const client = new ApiClient("http://test-api:3000");
    client.setAuthToken("jwt");

    await client.sendPrivateTyping(PEER);
    await client.sendGroupChatTyping(GROUP);

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `http://test-api:3000/api/friends/${PEER}/typing`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `http://test-api:3000/api/group-chats/${GROUP}/typing`,
      expect.objectContaining({ method: "POST" }),
    );
  });
});
