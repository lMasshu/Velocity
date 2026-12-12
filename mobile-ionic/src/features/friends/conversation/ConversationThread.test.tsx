import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useCallback } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import ToastHost from "../../../components/ToastHost";
import { ApiError } from "../../../services/apiClient";
import { fakeAuth, TEST_PLAYER, withAuth } from "../../../test/authTestUtils";
import { fakeMessageEvents } from "../../../test/fakeMessageEvents";
import ConversationThread from "./ConversationThread";
import type {
  ConversationAuthor,
  ConversationEntry,
  ConversationQuote,
} from "./conversationEntry";
import {
  TYPING_SIGNAL_INTERVAL_MS,
  TYPING_VISIBLE_MS,
  useConversationThread,
  type ConversationSource,
} from "./useConversationThread";
import { LONG_PRESS_MS } from "./useMessageGestures";

// Feuille d'actions et alerte Ionic rendues simplement (src/test/ionicOverlays.tsx).
vi.mock("@ionic/react", async (importOriginal) =>
  (await import("../../../test/ionicOverlays")).withSimpleOverlays(
    await importOriginal<typeof import("@ionic/react")>(),
  ),
);

// jsdom n'a pas d'événement de pointeur : un événement de souris qui en porte les champs,
// posé sur la fenêtre du document, celle que Testing Library utilise pour créer l'événement.
beforeAll(() => {
  const view = document.defaultView;
  if (!view || typeof view.PointerEvent === "function") return;
  class TestPointerEvent extends view.MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  Object.defineProperty(view, "PointerEvent", {
    value: TestPointerEvent,
    configurable: true,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface TestMessage {
  id: string;
  senderId: string;
  text: string;
  createdAt: string;
  edited: boolean;
  deleted: boolean;
  replyTo: ConversationQuote | null;
}

const ME = "moi";
const LEA = { id: "lea", username: "Léa" };
/** Identifiant de Léa dans les signaux du flux temps réel. */
const LEA_PEER_ID = "0a3e5c1d-6f1b-4c58-9d6e-2b7a8f9c0d11";
const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function message(change: Partial<TestMessage> & { id: string }): TestMessage {
  return {
    senderId: LEA.id,
    text: `Texte ${change.id}`,
    createdAt: minutesAgo(2),
    edited: false,
    deleted: false,
    replyTo: null,
    ...change,
  };
}

const RECEIVED = message({ id: "recu", text: "Sortie samedi ?" });
const MINE = message({
  id: "mien",
  senderId: ME,
  text: "Oui, au parc !",
  createdAt: minutesAgo(1),
});

function fakeSource(initial: TestMessage[]) {
  let messages = initial;
  const source: ConversationSource<TestMessage> = {
    load: vi.fn(async () => ({ messages, nextCursor: null })),
    send: vi.fn(async () => undefined),
    markRead: vi.fn(async () => undefined),
    edit: vi.fn(async (id: string, text: string) => {
      const saved = { ...message({ id }), ...find(id), text, edited: true };
      messages = messages.map((item) => (item.id === id ? saved : item));
      return saved;
    }),
    // Comme l’API : un message supprimé n’est plus renvoyé.
    remove: vi.fn(async (id: string) => {
      messages = messages.filter((item) => item.id !== id);
    }),
    refusal: vi.fn((error: unknown) =>
      error instanceof ApiError && error.status === 403
        ? "Conversation fermée."
        : null,
    ),
    matches: (signal) =>
      signal.type === "conversation" && signal.peerId === LEA_PEER_ID,
    typist: (signal) => {
      if (signal.type !== "typing") return null;
      if ("groupId" in signal) return signal.playerId;
      return signal.peerId === LEA_PEER_ID ? LEA.id : null;
    },
    senderOf: (item) => item.senderId,
    sendTyping: vi.fn(async () => undefined),
  };
  function find(id: string) {
    return messages.find((item) => item.id === id);
  }
  return {
    source,
    setMessages: (next: TestMessage[]) => {
      messages = next;
    },
  };
}

function Harness({
  source,
  typingAuthor,
  onRender,
}: {
  source: ConversationSource<TestMessage>;
  typingAuthor?: (playerId: string) => ConversationAuthor | null;
  onRender?: () => void;
}) {
  const thread = useConversationThread(source);
  onRender?.();
  const describe = useCallback(
    (item: TestMessage): ConversationEntry => ({
      kind: "message",
      id: item.id,
      createdAt: item.createdAt,
      author: item.senderId === ME ? { id: ME, username: "Toi" } : LEA,
      text: item.text,
      edited: item.edited,
      deleted: item.deleted,
      replyTo: item.replyTo,
    }),
    [],
  );
  return (
    <ConversationThread
      thread={thread}
      myId={ME}
      describe={describe}
      historyLabel="Messages"
      empty={<p>Aucun message</p>}
      maxLength={2000}
      typingAuthor={typingAuthor}
    />
  );
}

async function renderThread(messages: TestMessage[] = [RECEIVED, MINE]) {
  const fake = fakeSource(messages);
  render(
    <ToastHost>
      <Harness source={fake.source} />
    </ToastHost>,
  );
  await screen.findByRole("list", { name: "Messages" });
  return fake;
}

/** Bulle (élément qui ouvre le menu) du message qui contient ce texte. */
function bubble(text: string): HTMLElement {
  return screen.getByRole("button", { name: text });
}

function openMenu(text: string): HTMLElement {
  fireEvent.contextMenu(bubble(text));
  return screen.getByRole("dialog", { name: "Options du message" });
}

function menuLabels(menu: HTMLElement): string[] {
  return within(menu)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");
}

function choose(label: string): void {
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: label }),
  );
}

const draftField = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Ton message" });

describe("menu d’un message", () => {
  it("ne propose que les actions permises selon le message", async () => {
    const old = message({
      id: "ancien",
      senderId: ME,
      text: "Hier soir",
      createdAt: minutesAgo(20),
    });
    await renderThread([RECEIVED, old, MINE]);

    expect(menuLabels(openMenu("Sortie samedi ?"))).toEqual([
      "Répondre",
      "Copier",
      "Annuler",
    ]);
    choose("Annuler");
    expect(menuLabels(openMenu("Oui, au parc !"))).toEqual([
      "Répondre",
      "Copier",
      "Modifier",
      "Supprimer pour tout le monde",
      "Annuler",
    ]);
    choose("Annuler");
    // Plus de 15 minutes : la modification n'est plus proposée.
    expect(menuLabels(openMenu("Hier soir"))).toEqual([
      "Répondre",
      "Copier",
      "Supprimer pour tout le monde",
      "Annuler",
    ]);
  });

  it("n’affiche pas un message supprimé renvoyé par une API antérieure", async () => {
    const deleted = message({
      id: "supprime",
      senderId: ME,
      text: "Message supprimé",
      deleted: true,
    });
    await renderThread([RECEIVED, deleted]);

    expect(screen.queryByText("Message supprimé")).not.toBeInTheDocument();
    expect(
      document.querySelector("[data-message-id='supprime']"),
    ).not.toBeInTheDocument();
    // Le message reçu, désormais le dernier, porte l’arrêt de tabulation.
    expect(bubble("Sortie samedi ?")).toHaveAttribute("tabindex", "0");
  });

  it("s’ouvre au clavier, avec un seul arrêt de tabulation dans l’historique", async () => {
    await renderThread();

    expect(bubble("Oui, au parc !")).toHaveAttribute("tabindex", "0");
    expect(bubble("Sortie samedi ?")).toHaveAttribute("tabindex", "-1");
    expect(bubble("Oui, au parc !")).toHaveAttribute("aria-haspopup", "dialog");

    bubble("Oui, au parc !").focus();
    fireEvent.keyDown(bubble("Oui, au parc !"), { key: "ArrowUp" });
    expect(bubble("Sortie samedi ?")).toHaveFocus();
    expect(bubble("Sortie samedi ?")).toHaveAttribute("tabindex", "0");

    fireEvent.keyDown(bubble("Sortie samedi ?"), { key: "Enter" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    choose("Annuler");
    fireEvent.keyDown(bubble("Sortie samedi ?"), {
      key: "F10",
      shiftKey: true,
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("s’ouvre par appui long, sauf si le doigt bouge", async () => {
    await renderThread();
    vi.useFakeTimers();
    const target = bubble("Sortie samedi ?");

    fireEvent.pointerDown(target, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    });
    fireEvent.pointerMove(target, {
      pointerType: "touch",
      clientX: 10,
      clientY: 40,
    });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.pointerUp(target, { pointerType: "touch" });

    fireEvent.pointerDown(target, {
      pointerType: "touch",
      clientX: 10,
      clientY: 10,
    });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("empêche le menu natif au clic droit", async () => {
    await renderThread();
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      bubble("Sortie samedi ?").dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("copie le texte et le confirme", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await renderThread();

    openMenu("Sortie samedi ?");
    choose("Copier");
    await screen.findByText("Message copié.");
    expect(writeText).toHaveBeenCalledWith("Sortie samedi ?");
  });
});

describe("répondre", () => {
  it("affiche le bandeau, envoie la cible et le retire après l’envoi", async () => {
    const { source } = await renderThread();

    openMenu("Sortie samedi ?");
    choose("Répondre");
    expect(screen.getByText("Réponse à Léa")).toBeInTheDocument();
    expect(draftField()).toHaveFocus();
    expect(draftField()).toHaveAccessibleDescription(
      "Réponse à Léa Sortie samedi ?",
    );

    fireEvent.change(draftField(), { target: { value: "Oui !" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });
    await waitFor(() =>
      expect(source.send).toHaveBeenCalledWith(
        expect.objectContaining({ text: "Oui !", replyToId: "recu" }),
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("Réponse à Léa")).not.toBeInTheDocument(),
    );
  });

  it("répond à mon message « à Toi » et s’annule par le bouton ou Échap", async () => {
    const { source } = await renderThread();

    openMenu("Oui, au parc !");
    choose("Répondre");
    expect(screen.getByText("Réponse à Toi")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Annuler la réponse" }));
    expect(screen.queryByText("Réponse à Toi")).not.toBeInTheDocument();

    openMenu("Oui, au parc !");
    choose("Répondre");
    fireEvent.keyDown(draftField(), { key: "Escape" });
    expect(screen.queryByText("Réponse à Toi")).not.toBeInTheDocument();

    fireEvent.change(draftField(), { target: { value: "Sans réponse" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });
    await waitFor(() => expect(source.send).toHaveBeenCalledOnce());
    expect(vi.mocked(source.send).mock.calls[0][0]).not.toHaveProperty(
      "replyToId",
    );
  });

  it("répond en glissant la bulle vers la droite au-delà du seuil", async () => {
    await renderThread();
    const target = bubble("Sortie samedi ?");
    const line = target.closest("li");

    fireEvent.pointerDown(target, {
      pointerType: "touch",
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(target, {
      pointerType: "touch",
      clientX: 40,
      clientY: 2,
    });
    expect(line?.style.getPropertyValue("--friend-chat-swipe")).toBe("40px");
    fireEvent.pointerUp(target, { pointerType: "touch" });
    expect(screen.queryByText("Réponse à Léa")).not.toBeInTheDocument();

    fireEvent.pointerDown(target, {
      pointerType: "touch",
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(target, {
      pointerType: "touch",
      clientX: 200,
      clientY: 4,
    });
    // La bulle suit le doigt, plafonnée.
    expect(line?.style.getPropertyValue("--friend-chat-swipe")).toBe("88px");
    fireEvent.pointerUp(target, { pointerType: "touch" });
    expect(line?.style.getPropertyValue("--friend-chat-swipe")).toBe("0px");
    expect(screen.getByText("Réponse à Léa")).toBeInTheDocument();
    expect(draftField()).toHaveFocus();
  });

  it("garde le brouillon et retire la citation si le message cité n’est plus disponible", async () => {
    const { source } = await renderThread();
    vi.mocked(source.send).mockRejectedValueOnce(
      new ApiError(
        "Le message auquel tu réponds n’est plus disponible.",
        409,
        "REPLY_UNAVAILABLE",
      ),
    );

    openMenu("Sortie samedi ?");
    choose("Répondre");
    fireEvent.change(draftField(), { target: { value: "Oui !" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Le message auquel tu réponds n’est plus disponible.",
    );
    expect(screen.queryByText("Réponse à Léa")).not.toBeInTheDocument();
    expect(draftField()).toHaveValue("Oui !");
    expect(source.refusal).not.toHaveBeenCalled();

    fireEvent.keyDown(draftField(), { key: "Enter" });
    await waitFor(() => expect(source.send).toHaveBeenCalledTimes(2));
    const [first, second] = vi
      .mocked(source.send)
      .mock.calls.map(([submission]) => submission);
    expect(second).not.toHaveProperty("replyToId");
    expect(second.clientMessageId).not.toBe(first.clientMessageId);
  });

  it("garde la citation et le couple d’un envoi en échec jusqu’au réessai", async () => {
    const { source } = await renderThread();
    vi.mocked(source.send).mockRejectedValueOnce(new Error("Réseau coupé"));

    openMenu("Sortie samedi ?");
    choose("Répondre");
    fireEvent.change(draftField(), { target: { value: "Oui !" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Message non confirmé",
    );

    // Retirer ou changer la citation ferait repartir le texte sous un nouveau couple, en
    // double si le premier envoi avait abouti.
    const pending = "Réessaie d’abord l’envoi en échec, ou modifie son texte.";
    fireEvent.click(screen.getByRole("button", { name: "Annuler la réponse" }));
    expect(screen.getByRole("alert")).toHaveTextContent(pending);
    expect(screen.getByText("Réponse à Léa")).toBeInTheDocument();
    openMenu("Oui, au parc !");
    choose("Répondre");
    expect(screen.getByText("Réponse à Léa")).toBeInTheDocument();
    expect(screen.queryByText("Réponse à Toi")).not.toBeInTheDocument();

    fireEvent.keyDown(draftField(), { key: "Enter" });
    await waitFor(() => expect(source.send).toHaveBeenCalledTimes(2));
    const [first, second] = vi
      .mocked(source.send)
      .mock.calls.map(([submission]) => submission);
    expect(second).toEqual(first);
    expect(second).toMatchObject({ text: "Oui !", replyToId: "recu" });
  });
});

describe("citation dans l’historique", () => {
  it("cite le message, y ramène et affiche son état", async () => {
    const reply = message({
      id: "reponse",
      senderId: ME,
      text: "Oui !",
      replyTo: {
        id: "recu",
        author: LEA,
        text: "Sortie samedi ?",
        state: "visible",
      },
    });
    const toDeleted = message({
      id: "r2",
      text: "Dommage",
      replyTo: {
        id: "ailleurs",
        author: { id: ME, username: "Toi" },
        text: null,
        state: "deleted",
      },
    });
    const toHidden = message({
      id: "r3",
      text: "Vu",
      replyTo: { id: "cache", author: null, text: null, state: "unavailable" },
    });
    await renderThread([RECEIVED, reply, toDeleted, toHidden]);

    const replyLine = bubble("Oui !").closest("li");
    expect(replyLine).toHaveTextContent("Tu as répondu à Léa");
    // Une réponse ouvre un nouveau groupe, même juste après le même auteur.
    expect(replyLine).toHaveClass("friend-chat-group-start");
    fireEvent.click(
      within(replyLine as HTMLElement).getByText("Sortie samedi ?"),
    );
    expect(bubble("Sortie samedi ?").closest("li")).toHaveClass(
      "friend-chat-message-highlight",
    );
    expect(bubble("Sortie samedi ?")).toHaveFocus();

    expect(bubble("Dommage").closest("li")).toHaveTextContent(
      "Léa t’a répondu",
    );
    expect(bubble("Dommage").closest("li")).toHaveTextContent(
      "Message supprimé",
    );
    expect(bubble("Vu").closest("li")).toHaveTextContent(
      "Léa a répondu à un message",
    );
    expect(bubble("Vu").closest("li")).toHaveTextContent(
      "Message indisponible",
    );
    // Le menu offre le même retour au clavier, seulement si le message cité est chargé.
    expect(menuLabels(openMenu("Oui !"))).toContain("Voir le message cité");
    choose("Annuler");
    expect(menuLabels(openMenu("Dommage"))).not.toContain(
      "Voir le message cité",
    );
  });

  it("affiche la mention « Modifié »", async () => {
    await renderThread([{ ...RECEIVED, edited: true }]);
    expect(
      within(bubble("Sortie samedi ?").closest("li") as HTMLElement).getByText(
        "Modifié",
      ),
    ).toHaveClass("friend-chat-edited");
  });
});

describe("modifier", () => {
  it("préremplit le champ, enregistre, puis rend le brouillon d’avant", async () => {
    const { source } = await renderThread();
    fireEvent.change(draftField(), { target: { value: "Brouillon" } });

    openMenu("Oui, au parc !");
    choose("Modifier");
    expect(screen.getByText("Modification du message")).toBeInTheDocument();
    expect(draftField()).toHaveValue("Oui, au parc !");
    expect(draftField()).toHaveFocus();

    fireEvent.change(draftField(), { target: { value: "Oui, au lac !" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la modification" }),
    );
    await waitFor(() =>
      expect(source.edit).toHaveBeenCalledWith(
        "mien",
        "Oui, au lac !",
        expect.any(AbortSignal),
      ),
    );
    await screen.findByRole("button", { name: "Oui, au lac !" });
    expect(
      within(bubble("Oui, au lac !").closest("li") as HTMLElement).getByText(
        "Modifié",
      ),
    ).toBeInTheDocument();
    expect(draftField()).toHaveValue("Brouillon");
    expect(
      screen.queryByText("Modification du message"),
    ).not.toBeInTheDocument();
    expect(source.send).not.toHaveBeenCalled();
    // Relecture de la page récente après la modification.
    await waitFor(() => expect(source.load).toHaveBeenCalledTimes(2));
  });

  it("s’annule par Échap et rend le brouillon et la réponse en cours", async () => {
    const { source } = await renderThread();
    openMenu("Sortie samedi ?");
    choose("Répondre");
    fireEvent.change(draftField(), { target: { value: "Brouillon" } });

    openMenu("Oui, au parc !");
    choose("Modifier");
    fireEvent.keyDown(draftField(), { key: "Escape" });

    expect(draftField()).toHaveValue("Brouillon");
    expect(screen.getByText("Réponse à Léa")).toBeInTheDocument();
    expect(source.edit).not.toHaveBeenCalled();
  });

  it.each([
    [
      "EDIT_WINDOW_CLOSED",
      409,
      "Le délai de 15 minutes pour modifier ce message est passé.",
    ],
    ["MESSAGE_DELETED", 409, "Ce message a été supprimé."],
    ["MESSAGE_NOT_FOUND", 404, "Ce message n’existe plus."],
  ])(
    "affiche le refus %s sans fermer la conversation",
    async (code, status, text) => {
      const { source } = await renderThread();
      vi.mocked(source.edit).mockRejectedValueOnce(
        new ApiError("Refus", status, code),
      );

      openMenu("Oui, au parc !");
      choose("Modifier");
      fireEvent.change(draftField(), { target: { value: "Autre" } });
      fireEvent.keyDown(draftField(), { key: "Enter" });

      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(
        screen.getByRole("list", { name: "Messages" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Modification du message"),
      ).not.toBeInTheDocument();
      expect(draftField()).toHaveValue("");
      expect(source.refusal).not.toHaveBeenCalled();
    },
  );

  it("garde la modification ouverte après une erreur passagère", async () => {
    const { source } = await renderThread();
    vi.mocked(source.edit).mockRejectedValueOnce(new TypeError("réseau"));

    openMenu("Oui, au parc !");
    choose("Modifier");
    fireEvent.change(draftField(), { target: { value: "Autre" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Modification non enregistrée. Réessaie.",
    );
    expect(screen.getByText("Modification du message")).toBeInTheDocument();
    expect(draftField()).toHaveValue("Autre");
  });

  it("ferme la conversation sur un refus durable de la source", async () => {
    const { source } = await renderThread();
    vi.mocked(source.edit).mockRejectedValueOnce(new ApiError("Non", 403));

    openMenu("Oui, au parc !");
    choose("Modifier");
    fireEvent.change(draftField(), { target: { value: "Autre" } });
    fireEvent.keyDown(draftField(), { key: "Enter" });

    expect(await screen.findByText("Conversation fermée.")).toBeInTheDocument();
    expect(source.refusal).toHaveBeenCalledWith(expect.any(ApiError), "edit");
  });
});

describe("supprimer", () => {
  it("demande confirmation, puis retire le message sans trace", async () => {
    const { source } = await renderThread();

    openMenu("Oui, au parc !");
    choose("Supprimer pour tout le monde");
    const confirm = screen.getByRole("alertdialog", {
      name: "Supprimer ce message pour tout le monde ?",
    });
    fireEvent.click(within(confirm).getByRole("button", { name: "Annuler" }));
    expect(source.remove).not.toHaveBeenCalled();

    openMenu("Oui, au parc !");
    choose("Supprimer pour tout le monde");
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );
    await waitFor(() =>
      expect(source.remove).toHaveBeenCalledWith(
        "mien",
        expect.any(AbortSignal),
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Oui, au parc !" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      document.querySelector("[data-message-id='mien']"),
    ).not.toBeInTheDocument();
    // Rien ne s’affiche à sa place ; seul un lecteur d’écran entend l’annonce.
    const announcement = screen
      .getAllByRole("status")
      .find((status) => status.textContent === "Message supprimé.");
    expect(announcement).toHaveClass("sq-visually-hidden");
  });

  it("annonce chaque suppression, même deux de suite", async () => {
    const other = message({ id: "autre", senderId: ME, text: "À demain" });
    await renderThread([RECEIVED, MINE, other]);

    const removeAndWait = async (text: string) => {
      openMenu(text);
      choose("Supprimer pour tout le monde");
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", {
          name: "Supprimer",
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: text }),
        ).not.toBeInTheDocument(),
      );
    };
    const announced = () =>
      screen
        .getAllByRole("status")
        .map((status) => status.textContent ?? "")
        .find((text) => text.startsWith("Message supprimé."));

    await removeAndWait("Oui, au parc !");
    const first = announced();
    await removeAndWait("À demain");
    // Un texte différent : le lecteur d’écran relit l’annonce.
    expect(announced()).not.toBe(first);
    expect(announced()?.trim()).toBe("Message supprimé.");
  });

  it("donne le focus à la bulle voisine quand la bulle supprimée l’avait", async () => {
    await renderThread();

    bubble("Oui, au parc !").focus();
    fireEvent.keyDown(bubble("Oui, au parc !"), { key: "Enter" });
    choose("Supprimer pour tout le monde");
    // Comme Ionic à la fermeture de l'alerte, le focus revient sur la bulle, qui disparaît.
    bubble("Oui, au parc !").focus();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );

    await waitFor(() => expect(bubble("Sortie samedi ?")).toHaveFocus());
    expect(bubble("Sortie samedi ?")).toHaveAttribute("tabindex", "0");
  });

  it("laisse le focus en place s’il était ailleurs que sur la bulle supprimée", async () => {
    await renderThread();

    openMenu("Oui, au parc !");
    choose("Supprimer pour tout le monde");
    draftField().focus();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Oui, au parc !" }),
      ).not.toBeInTheDocument(),
    );
    expect(draftField()).toHaveFocus();
  });

  it("signale un message disparu sans fermer la conversation", async () => {
    const { source } = await renderThread();
    vi.mocked(source.remove).mockRejectedValueOnce(
      new ApiError("Message introuvable.", 404, "MESSAGE_NOT_FOUND"),
    );

    openMenu("Oui, au parc !");
    choose("Supprimer pour tout le monde");
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce message n’existe plus.",
    );
    expect(screen.getByRole("list", { name: "Messages" })).toBeInTheDocument();
    expect(source.refusal).not.toHaveBeenCalled();
  });
});

describe("temps réel", () => {
  const OTHER_PEER = "7d1f0e2c-3b4a-4c5d-8e6f-9a0b1c2d3e4f";

  async function renderLive(
    options: {
      connected?: boolean;
      readReceipts?: boolean;
      typingAuthor?: (playerId: string) => ConversationAuthor | null;
      messages?: TestMessage[];
    } = {},
  ) {
    const feed = fakeMessageEvents();
    const fake = fakeSource(options.messages ?? [RECEIVED, MINE]);
    const renders = { count: 0 };
    render(
      withAuth(
        <feed.Provider connected={options.connected}>
          <ToastHost>
            <Harness
              source={fake.source}
              typingAuthor={options.typingAuthor}
              onRender={() => {
                renders.count += 1;
              }}
            />
          </ToastHost>
        </feed.Provider>,
        fakeAuth({
          player: {
            ...TEST_PLAYER,
            readReceipts: options.readReceipts ?? true,
          },
        }),
      ),
    );
    await screen.findByRole("list", { name: "Messages" });
    await waitFor(() => expect(fake.source.load).toHaveBeenCalledTimes(1));
    return { ...fake, feed, renders };
  }

  const typingStatus = () =>
    screen
      .getAllByRole("status")
      .find((element) => element.classList.contains("sq-visually-hidden"));

  it("relit la page récente sur un signal de cette conversation seulement", async () => {
    const { source, feed, setMessages } = await renderLive({ connected: true });

    feed.emit({ type: "conversation", peerId: OTHER_PEER });
    feed.emit({ type: "groups" });
    feed.emit({ type: "group", groupId: OTHER_PEER });
    expect(source.load).toHaveBeenCalledTimes(1);

    setMessages([RECEIVED, MINE, message({ id: "neuf", text: "J’arrive" })]);
    feed.emit({ type: "conversation", peerId: LEA_PEER_ID });
    expect(await screen.findByText("J’arrive")).toBeInTheDocument();
    expect(source.load).toHaveBeenCalledTimes(2);

    // Reconnexion du flux : les signaux perdus pendant la coupure sont rattrapés.
    feed.emit({ type: "connected" });
    await waitFor(() => expect(source.load).toHaveBeenCalledTimes(3));
  });

  it("relève toutes les 5 s quand le flux est coupé", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const cut = await renderLive({ connected: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(cut.source.load).toHaveBeenCalledTimes(2);
  });

  it("espace le relevé de secours quand le flux est ouvert", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { source } = await renderLive({ connected: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(source.load).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(source.load).toHaveBeenCalledTimes(2);
  });

  it("affiche « Léa écrit… » avec son avatar, sans rendu pour un signal répété, puis l’efface après 6 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { feed, renders } = await renderLive();
    expect(typingStatus()).toBeEmptyDOMElement();

    feed.emit({ type: "typing", peerId: LEA_PEER_ID });
    expect(typingStatus()).toHaveTextContent("Léa écrit…");
    const indicator = document.querySelector(".friend-chat-typing");
    expect(indicator).toHaveAttribute("aria-hidden", "true");
    expect(indicator?.querySelectorAll(".friend-chat-avatar")).toHaveLength(1);
    expect(indicator?.querySelectorAll(".friend-chat-typing-dot")).toHaveLength(
      3,
    );

    // Signal répété 4 s plus tard : rien ne change à l’écran, aucun rendu.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    const before = renders.count;
    feed.emit({ type: "typing", peerId: LEA_PEER_ID });
    expect(renders.count).toBe(before);

    // L’expiration part du dernier signal.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TYPING_VISIBLE_MS - 1_000);
    });
    expect(typingStatus()).toHaveTextContent("Léa écrit…");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(typingStatus()).toBeEmptyDOMElement();
    expect(document.querySelector(".friend-chat-typing")).toBeNull();
  });

  it("retire « écrit… » dès que la page relue contient un nouveau message de Léa", async () => {
    const { feed, setMessages } = await renderLive();
    feed.emit({ type: "typing", peerId: LEA_PEER_ID });
    expect(typingStatus()).toHaveTextContent("Léa écrit…");

    // Un de mes messages ne change rien.
    setMessages([RECEIVED, MINE, message({ id: "a-moi", senderId: ME })]);
    feed.emit({ type: "conversation", peerId: LEA_PEER_ID });
    await screen.findByText("Texte a-moi");
    expect(typingStatus()).toHaveTextContent("Léa écrit…");

    setMessages([
      RECEIVED,
      MINE,
      message({ id: "a-moi", senderId: ME }),
      message({ id: "de-lea", text: "Me voilà" }),
    ]);
    feed.emit({ type: "conversation", peerId: LEA_PEER_ID });
    await screen.findByText("Me voilà");
    await waitFor(() => expect(typingStatus()).toBeEmptyDOMElement());
  });

  it("nomme deux membres, puis « Plusieurs membres », avec trois avatars au plus", async () => {
    const members: Record<string, ConversationAuthor> = {
      hugo: { id: "hugo", username: "Hugo" },
      max: { id: "max", username: "Max" },
      zoe: { id: "zoe", username: "Zoé" },
    };
    const { feed } = await renderLive({
      typingAuthor: (playerId) => members[playerId] ?? null,
    });
    const typing = (playerId: string) =>
      feed.emit({ type: "typing", groupId: "groupe", playerId });

    typing(LEA.id);
    typing("hugo");
    expect(typingStatus()).toHaveTextContent("Léa et Hugo écrivent…");

    typing("max");
    typing("zoe");
    typing("inconnu");
    expect(typingStatus()).toHaveTextContent("Plusieurs membres écrivent…");
    expect(
      document.querySelectorAll(".friend-chat-typing .friend-chat-avatar"),
    ).toHaveLength(3);
  });

  it("ignore mon propre signal et affiche un membre introuvable sans avatar", async () => {
    const { feed } = await renderLive();
    feed.emit({ type: "typing", groupId: "groupe", playerId: ME });
    expect(document.querySelector(".friend-chat-typing")).toBeNull();

    feed.emit({ type: "typing", groupId: "groupe", playerId: "inconnu" });
    expect(typingStatus()).toHaveTextContent("Un membre écrit…");
    expect(document.querySelector(".friend-chat-typing")).toHaveClass(
      "is-anonymous",
    );
  });
});

describe("envoi de « en train d’écrire »", () => {
  async function renderTyping(readReceipts = true) {
    const fake = fakeSource([RECEIVED, MINE]);
    render(
      withAuth(
        <ToastHost>
          <Harness source={fake.source} />
        </ToastHost>,
        fakeAuth({ player: { ...TEST_PLAYER, readReceipts } }),
      ),
    );
    await screen.findByRole("list", { name: "Messages" });
    return fake;
  }

  it("envoie au plus un signal toutes les 3 s, jamais pour un brouillon vide", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { source } = await renderTyping();

    fireEvent.change(draftField(), { target: { value: "   " } });
    expect(source.sendTyping).not.toHaveBeenCalled();

    fireEvent.change(draftField(), { target: { value: "S" } });
    fireEvent.change(draftField(), { target: { value: "Sa" } });
    expect(source.sendTyping).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TYPING_SIGNAL_INTERVAL_MS);
    });
    fireEvent.change(draftField(), { target: { value: "Sal" } });
    expect(source.sendTyping).toHaveBeenCalledTimes(2);
  });

  it("ignore l’échec d’un signal", async () => {
    const { source } = await renderTyping();
    vi.mocked(source.sendTyping).mockRejectedValue(
      new ApiError("Trop de requêtes.", 429),
    );
    fireEvent.change(draftField(), { target: { value: "Salut" } });
    await waitFor(() => expect(source.sendTyping).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("n’envoie rien pendant la modification d’un message", async () => {
    const { source } = await renderTyping();
    openMenu("Oui, au parc !");
    choose("Modifier");
    fireEvent.change(draftField(), { target: { value: "Oui, au lac !" } });
    expect(source.sendTyping).not.toHaveBeenCalled();
  });

  it("n’envoie rien quand mon « Vu » est coupé", async () => {
    const { source } = await renderTyping(false);
    fireEvent.change(draftField(), { target: { value: "Salut" } });
    expect(source.sendTyping).not.toHaveBeenCalled();
  });
});
