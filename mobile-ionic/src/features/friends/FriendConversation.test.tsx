import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  apiClient,
  type PrivateMessageDto,
  type PublicPlayerDto,
} from "../../services/apiClient";
import { fakeMessageEvents } from "../../test/fakeMessageEvents";
import FriendConversation from "./FriendConversation";

// Feuille d'actions et alerte Ionic rendues simplement (src/test/ionicOverlays.tsx).
vi.mock("@ionic/react", async (importOriginal) =>
  (await import("../../test/ionicOverlays")).withSimpleOverlays(
    await importOriginal<typeof import("@ionic/react")>(),
  ),
);

const peer: PublicPlayerDto = {
  id: "lea",
  username: "Léa",
  level: 1,
  experience: 0,
  createdAt: "2026-11-30T10:00:00.000Z",
};
const first: PrivateMessageDto = {
  id: "premier",
  senderId: "moi",
  text: "Sortie samedi ?",
  createdAt: "2026-11-30T10:00:00.000Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};
const second: PrivateMessageDto = {
  id: "second",
  senderId: peer.id,
  text: "Oui, au parc !",
  createdAt: "2026-11-30T10:01:00.000Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};

beforeEach(() => {
  vi.spyOn(apiClient, "markPrivateMessagesRead").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("conversation individuelle", () => {
  it("charge les messages précédents et garde l’ordre après réouverture", async () => {
    const load = vi
      .spyOn(apiClient, "getPrivateMessages")
      .mockResolvedValueOnce({ messages: [second], nextCursor: second.id })
      .mockResolvedValueOnce({ messages: [first], nextCursor: null })
      .mockResolvedValue({ messages: [first, second], nextCursor: null });
    const screenBefore = render(<FriendConversation myId="moi" peer={peer} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Messages précédents" }),
    );
    await screen.findByText(first.text);
    expect(load).toHaveBeenCalledWith(
      peer.id,
      second.id,
      expect.any(AbortSignal),
    );

    screenBefore.unmount();
    render(<FriendConversation myId="moi" peer={peer} />);
    const history = await screen.findByRole("list", {
      name: "Messages de la conversation",
    });
    const items = within(history).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent(first.text);
    expect(items[1]).toHaveTextContent(second.text);
    expect(items[0]).toHaveAttribute("data-message-side", "own");
    expect(items[1]).toHaveAttribute("data-message-side", "received");
    // Comme sur Instagram, les noms ne se lisent qu’avec un lecteur d’écran.
    expect(within(items[0]).getByText("Toi")).toHaveClass("sq-visually-hidden");
    expect(within(items[1]).getByText(peer.username)).toHaveClass(
      "sq-visually-hidden",
    );
    await waitFor(() =>
      expect(apiClient.markPrivateMessagesRead).toHaveBeenCalledWith(
        peer.id,
        second.id,
        expect.any(AbortSignal),
      ),
    );
  });

  it("regroupe les messages façon Instagram et date les longues pauses", async () => {
    // Dates en heure locale : le jour d’un message se lit dans le fuseau de l’appareil.
    const at = (
      text: string,
      senderId: string,
      date: Date,
    ): PrivateMessageDto => ({
      id: text,
      senderId,
      text,
      createdAt: date.toISOString(),
      editedAt: null,
      deleted: false,
      replyTo: null,
    });
    const on30 = (hour: number, minute: number) =>
      new Date(2026, 10, 30, hour, minute);
    const messages = [
      at("Prêt ?", peer.id, on30(11, 0)),
      at("On part du parc", peer.id, on30(11, 4)),
      at("Tu es rentré ?", peer.id, on30(12, 30)),
      at("Oui, à l’instant", "moi", on30(12, 31)),
      at("Belle sortie", "moi", on30(12, 37)),
      at("Bonne nuit", "moi", on30(23, 58)),
      // Trois minutes plus tard, mais le lendemain : un nouveau groupe, daté.
      at("Déjà minuit", "moi", new Date(2026, 11, 1, 0, 1)),
    ];
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages,
      nextCursor: null,
    });
    render(<FriendConversation myId="moi" peer={peer} />);

    const history = await screen.findByRole("list", {
      name: "Messages de la conversation",
    });
    const items = within(history)
      .getAllByRole("listitem")
      .filter((item) => item.hasAttribute("data-message-side"));
    // Plus de 5 minutes d’écart, ou un autre auteur : un nouveau groupe.
    expect(
      items.map((item) => item.classList.contains("friend-chat-group-start")),
    ).toEqual([true, false, true, true, true, true, true]);
    expect(
      items.map((item) => item.classList.contains("friend-chat-group-end")),
    ).toEqual([false, true, true, true, true, true, true]);
    // Repères centrés : la date et l’heure au premier message d’un jour, l’heure seule
    // après une pause d’au moins 15 minutes, masquée aux lecteurs d’écran qui lisent déjà
    // celle de chaque message. Ni nom ni heure sous les bulles, sauf pour ces lecteurs.
    const dayTime = new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "long",
      timeStyle: "short",
    });
    const time = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short" });
    const dateOf = (index: number) => new Date(messages[index].createdAt);
    const separators = Array.from(
      history.querySelectorAll(".friend-chat-date"),
      (separator) => ({
        text: separator.textContent,
        hidden: separator.getAttribute("aria-hidden") === "true",
      }),
    );
    expect(separators).toEqual([
      { text: dayTime.format(dateOf(0)), hidden: false },
      { text: time.format(dateOf(2)), hidden: true },
      { text: time.format(dateOf(5)), hidden: true },
      { text: dayTime.format(dateOf(6)), hidden: false },
    ]);
    for (const item of items) {
      expect(within(item).getByText(/^(Toi|Léa)$/)).toHaveClass(
        "sq-visually-hidden",
      );
      expect(item.querySelector("time")).toHaveClass("sq-visually-hidden");
    }
  });

  it("limite un groupe à 5 minutes depuis son premier message, même par petits écarts", async () => {
    const at = (
      text: string,
      minute: number,
      second: number,
    ): PrivateMessageDto => ({
      id: text,
      senderId: "moi",
      text,
      createdAt: new Date(2026, 11, 11, 15, minute, second).toISOString(),
      editedAt: null,
      deleted: false,
      replyTo: null,
    });
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [
        at("hello", 45, 29),
        at("ça va", 47, 43),
        at("ll", 51, 3),
        at("ok", 52, 0),
      ],
      nextCursor: null,
    });
    render(<FriendConversation myId="moi" peer={peer} />);

    const history = await screen.findByRole("list", {
      name: "Messages de la conversation",
    });
    const items = within(history)
      .getAllByRole("listitem")
      .filter((item) => item.hasAttribute("data-message-side"));
    // « ll » arrive 3 min 20 après « ça va », mais 5 min 34 après « hello », qui ouvre le
    // groupe : il en ouvre un nouveau, que « ok » prolonge.
    expect(
      items.map((item) => item.classList.contains("friend-chat-group-start")),
    ).toEqual([true, false, true, false]);
    expect(
      items.map((item) => item.classList.contains("friend-chat-group-end")),
    ).toEqual([false, true, false, true]);
  });

  it("affiche l’heure après un quart d’heure sans message", async () => {
    const at = (
      text: string,
      hour: number,
      minute: number,
      second: number,
    ): PrivateMessageDto => ({
      id: text,
      senderId: "moi",
      text,
      createdAt: new Date(2026, 11, 11, hour, minute, second).toISOString(),
      editedAt: null,
      deleted: false,
      replyTo: null,
    });
    const messages = [
      at("hello", 15, 45, 29),
      at("ll", 15, 51, 3),
      // 34 min 44 s de silence : sans heure sous les bulles, rien ne le disait.
      at("dd", 16, 25, 47),
      // 14 min 59 s : pas encore une pause.
      at("ok", 16, 40, 46),
      // 15 min pile : une pause.
      at("re", 16, 55, 46),
    ];
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages,
      nextCursor: null,
    });
    render(<FriendConversation myId="moi" peer={peer} />);

    const history = await screen.findByRole("list", {
      name: "Messages de la conversation",
    });
    const dayTime = new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "long",
      timeStyle: "short",
    });
    const time = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short" });
    const dateOf = (index: number) => new Date(messages[index].createdAt);
    expect(
      Array.from(
        history.querySelectorAll(".friend-chat-date"),
        (separator) => separator.textContent,
      ),
    ).toEqual([
      dayTime.format(dateOf(0)),
      time.format(dateOf(2)),
      time.format(dateOf(4)),
    ]);
  });

  it("affiche « Vu » sous mon dernier message une fois lu, et seulement là", async () => {
    const load = vi.spyOn(apiClient, "getPrivateMessages");
    const third: PrivateMessageDto = {
      id: "troisieme",
      senderId: "moi",
      text: "Départ à 9 h ?",
      createdAt: "2026-11-30T10:00:30.000Z",
      editedAt: null,
      deleted: false,
      replyTo: null,
    };
    // Rangs des messages sous lesquels « Vu » s’affiche.
    const show = async (messages: PrivateMessageDto[]) => {
      load.mockResolvedValue({ messages, nextCursor: null });
      const view = render(<FriendConversation myId="moi" peer={peer} />);
      await screen.findByText(messages[0].text);
      const seenUnder = screen
        .getAllByRole("listitem")
        .filter((item) => item.hasAttribute("data-message-side"))
        .flatMap((item, index) =>
          within(item).queryByText("Vu") ? [index] : [],
        );
      view.unmount();
      return seenUnder;
    };

    expect(await show([{ ...first, seen: false }])).toEqual([]);
    expect(await show([{ ...first, seen: true }])).toEqual([0]);
    // Deux de mes messages lus : un seul « Vu », sous le dernier.
    expect(
      await show([
        { ...first, seen: true },
        { ...third, seen: true },
      ]),
    ).toEqual([1]);
    // Une réponse arrivée après : le « Vu » n’a plus lieu d’être.
    expect(await show([{ ...first, seen: true }, second])).toEqual([]);
  });

  it("fait apparaître « Vu » au rafraîchissement suivant, sans rouvrir la conversation", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.spyOn(apiClient, "getPrivateMessages")
        .mockResolvedValueOnce({
          messages: [{ ...first, seen: false }],
          nextCursor: null,
        })
        .mockResolvedValue({
          messages: [{ ...first, seen: true }],
          nextCursor: null,
        });
      render(<FriendConversation myId="moi" peer={peer} />);
      await screen.findByText(first.text);
      expect(screen.queryByText("Vu")).toBeNull();

      // REFRESH_MS : la conversation ouverte se relit toutes les 5 secondes.
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(await screen.findByText("Vu")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("quand le clavier s’ouvre", () => {
    /** Zone des messages aux dimensions réglables, et son ResizeObserver déclenché à la main. */
    async function renderResizableHistory() {
      const resizeCallbacks: ResizeObserverCallback[] = [];
      const observed: Element[] = [];
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: ResizeObserverCallback) {
            resizeCallbacks.push(callback);
          }
          observe(element: Element) {
            observed.push(element);
          }
          disconnect() {}
        },
      );
      vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
        messages: [first, second],
        nextCursor: null,
      });
      render(<FriendConversation myId="moi" peer={peer} />);
      const list = await screen.findByRole("list", {
        name: "Messages de la conversation",
      });
      const scroller = list.parentElement as HTMLElement;
      await waitFor(() => expect(observed).toContain(scroller));
      const size = { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 };
      Object.defineProperty(scroller, "scrollHeight", {
        configurable: true,
        get: () => size.scrollHeight,
      });
      Object.defineProperty(scroller, "clientHeight", {
        configurable: true,
        get: () => size.clientHeight,
      });
      Object.defineProperty(scroller, "scrollTop", {
        configurable: true,
        get: () => size.scrollTop,
        set: (value: number) => {
          size.scrollTop = value;
        },
      });
      const resize = (clientHeight: number) => {
        size.clientHeight = clientHeight;
        act(() =>
          resizeCallbacks.forEach((callback) =>
            callback([], {} as ResizeObserver),
          ),
        );
      };
      return { scroller, size, resize };
    }

    afterEach(() => vi.unstubAllGlobals());

    it("garde les derniers messages visibles", async () => {
      const { size, resize } = await renderResizableHistory();

      // Le clavier rétrécit la zone de 150 px sans changer sa position de défilement.
      resize(250);

      expect(size.scrollTop).toBe(size.scrollHeight);
      expect(
        screen.queryByRole("button", { name: "Derniers messages" }),
      ).toBeNull();
    });

    it("laisse en place un historique remonté par le joueur", async () => {
      const { scroller, size, resize } = await renderResizableHistory();
      size.scrollTop = 100;
      fireEvent.scroll(scroller);
      await screen.findByRole("button", { name: "Derniers messages" });

      resize(250);

      expect(size.scrollTop).toBe(100);
    });
  });

  it("bloque un message vide et réessaie après une panne avec le même identifiant", async () => {
    const load = vi
      .spyOn(apiClient, "getPrivateMessages")
      .mockResolvedValue({ messages: [], nextCursor: null });
    const send = vi
      .spyOn(apiClient, "sendPrivateMessage")
      .mockRejectedValueOnce(new TypeError("réseau inaccessible"))
      .mockResolvedValueOnce(undefined);
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Envoyer" })).toBeDisabled();
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: first.text } });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Message non confirmé",
    );
    expect(input).toHaveValue(first.text);

    load.mockResolvedValue({ messages: [first], nextCursor: null });
    fireEvent.click(screen.getByRole("button", { name: "Réessayer l’envoi" }));
    expect(await screen.findByText(first.text)).toBeInTheDocument();
    expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
    expect(input).toHaveValue("");
  });

  it("envoie avec Entrée, une seule fois, sans quitter le champ", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    let confirmSend: () => void = () => undefined;
    const send = vi.spyOn(apiClient, "sendPrivateMessage").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirmSend = resolve;
        }),
    );
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    expect(input).toHaveAttribute("enterkeyhint", "send");
    input.focus();
    fireEvent.change(input, { target: { value: `  ${first.text}  ` } });

    const notCancelled = fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(notCancelled).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      peer.id,
      { clientMessageId: expect.any(String), text: first.text },
      expect.any(AbortSignal),
    );
    expect(input).toHaveFocus();
    // Pendant l'envoi, le champ reste modifiable : désactivé, il perdrait le focus, et en
    // lecture seule, Chrome pour Android referme quand même le clavier.
    expect(input).not.toHaveAttribute("readonly");
    expect(input).not.toBeDisabled();

    confirmSend();
    await waitFor(() => expect(input).toHaveValue(""));
    expect(input).toHaveFocus();
  });

  it("garde le texte tapé pendant l’envoi pour le message suivant", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    let confirmSend: () => void = () => undefined;
    vi.spyOn(apiClient, "sendPrivateMessage").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirmSend = resolve;
        }),
    );
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: first.text } });
    fireEvent.keyDown(input, { key: "Enter" });

    fireEvent.change(input, { target: { value: `${first.text} Et toi ?` } });
    confirmSend();

    await waitFor(() => expect(input).toHaveValue("Et toi ?"));
  });

  it("ne renvoie pas l’ancien texte quand il a changé pendant un envoi en échec", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    let failSend: () => void = () => undefined;
    const send = vi
      .spyOn(apiClient, "sendPrivateMessage")
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            failSend = () => reject(new TypeError("réseau inaccessible"));
          }),
      )
      .mockResolvedValueOnce(undefined);
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: first.text } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "Autre chose" } });
    failSend();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Message non confirmé",
    );

    // Le texte affiché a changé : il part comme un nouveau message, pas en relance du premier.
    expect(input).toHaveValue("Autre chose");
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][1]).toEqual({
      clientMessageId: expect.any(String),
      text: "Autre chose",
    });
    expect(send.mock.calls[1][1].clientMessageId).not.toBe(
      send.mock.calls[0][1].clientMessageId,
    );
  });

  it("garde le focus dans le champ quand on touche le bouton d’envoi", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: first.text } });

    // Sans action par défaut, le toucher ne déplace pas le focus : le clavier reste ouvert.
    expect(
      fireEvent.pointerDown(screen.getByRole("button", { name: "Envoyer" })),
    ).toBe(false);
  });

  it("garde Maj+Entrée et la saisie composée pour écrire", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const send = vi.spyOn(apiClient, "sendPrivateMessage");
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "Première ligne" } });

    expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(
      true,
    );
    expect(fireEvent.keyDown(input, { key: "Enter", isComposing: true })).toBe(
      true,
    );
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(input).toHaveValue("Première ligne");
  });

  it("ignore la répétition d’Entrée quand la touche reste enfoncée", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    const send = vi
      .spyOn(apiClient, "sendPrivateMessage")
      .mockResolvedValue(undefined);
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: first.text } });

    // Répétition automatique de la touche : ni envoi, ni saut de ligne.
    expect(fireEvent.keyDown(input, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("n’envoie pas une seconde fois quand Entrée suit de près la confirmation", async () => {
    const load = vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [],
      nextCursor: null,
    });
    let confirmSend: () => void = () => undefined;
    const send = vi.spyOn(apiClient, "sendPrivateMessage").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirmSend = resolve;
        }),
    );
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: first.text } });
    fireEvent.keyDown(input, { key: "Enter" });

    // La réponse arrive, puis une Entrée avant que React n'affiche le champ vidé.
    await act(async () => {
      confirmSend();
      await Promise.resolve();
      // Fenêtre atteinte : la réussite a relancé la lecture, mais le champ n'est pas encore vidé.
      expect(load).toHaveBeenCalledTimes(2);
      expect(input).toHaveValue(first.text);
      fireEvent.keyDown(input, { key: "Enter" });
    });

    expect(send).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(input).toHaveValue(""));
  });

  it("masque la conversation si l’autorisation a été retirée", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [first],
      nextCursor: null,
    });
    vi.spyOn(apiClient, "sendPrivateMessage").mockRejectedValue(
      new ApiError("Accès refusé", 403),
    );
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "Test" } });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "suivre mutuellement",
      ),
    );
    expect(screen.queryByText(first.text)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Ton message" }),
    ).not.toBeInTheDocument();
  });

  it("ferme la conversation quand le joueur devient introuvable", async () => {
    vi.spyOn(apiClient, "getPrivateMessages")
      .mockResolvedValueOnce({ messages: [first], nextCursor: null })
      .mockRejectedValue(new ApiError("Joueur introuvable.", 404));
    render(<FriendConversation myId="moi" peer={peer} />);
    await screen.findByText(first.text);

    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Cette conversation n’est plus disponible.",
    );
    expect(screen.queryByText(first.text)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Ton message" }),
    ).not.toBeInTheDocument();
  });

  it("ferme la conversation si l’envoi vise un joueur devenu introuvable", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [first],
      nextCursor: null,
    });
    vi.spyOn(apiClient, "sendPrivateMessage").mockRejectedValue(
      new ApiError("Joueur introuvable.", 404),
    );
    render(<FriendConversation myId="moi" peer={peer} />);
    const input = await screen.findByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "Test" } });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Cette conversation n’est plus disponible.",
      ),
    );
    expect(screen.queryByText(first.text)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Ton message" }),
    ).not.toBeInTheDocument();
  });

  it("garde la conversation quand le repère de lecture vise un message disparu", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [second],
      nextCursor: null,
    });
    const markRead = vi
      .spyOn(apiClient, "markPrivateMessagesRead")
      .mockRejectedValue(
        new ApiError("Message introuvable dans la conversation.", 404),
      );
    render(<FriendConversation myId="moi" peer={peer} />);

    await waitFor(() => expect(markRead).toHaveBeenCalled());
    // Laisse le refus du serveur traverser la chaîne de promesses avant de vérifier l’écran.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(screen.getByText(second.text)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("réponses, modification et suppression 1 à 1", () => {
  const recent = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const mine: PrivateMessageDto = {
    ...first,
    text: "Départ à 9 h",
    createdAt: recent(2),
  };
  const reply: PrivateMessageDto = {
    ...second,
    text: "Parfait",
    createdAt: recent(1),
    editedAt: recent(1),
    replyTo: { id: mine.id, senderId: "moi", text: mine.text, deleted: false },
  };

  function openMenu(text: string) {
    fireEvent.contextMenu(screen.getByRole("button", { name: text }));
    return screen.getByRole("dialog", { name: "Options du message" });
  }

  it("cite le message, signale la modification au-dessus de la bulle et cache un message supprimé", async () => {
    const deleted: PrivateMessageDto = {
      ...second,
      id: "supprime",
      text: "Message supprimé",
      createdAt: recent(0),
      deleted: true,
    };
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [mine, reply, deleted],
      nextCursor: null,
    });
    render(<FriendConversation myId="moi" peer={peer} />);

    const line = (
      await screen.findByRole("button", { name: "Parfait" })
    ).closest("li");
    expect(line).toHaveTextContent(`${peer.username} t’a répondu`);
    expect(line).toHaveTextContent("Départ à 9 h");
    // Comme sur Instagram, « Modifié » est au-dessus de la bulle.
    const edited = within(line as HTMLElement).getByText("Modifié");
    expect(
      edited.compareDocumentPosition(
        screen.getByRole("button", { name: "Parfait" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Un message supprimé renvoyé par une API antérieure n’est pas affiché.
    expect(screen.queryByText("Message supprimé")).not.toBeInTheDocument();
  });

  it("envoie une réponse avec la cible choisie", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [mine, reply],
      nextCursor: null,
    });
    const send = vi
      .spyOn(apiClient, "sendPrivateMessage")
      .mockResolvedValue(undefined);
    render(<FriendConversation myId="moi" peer={peer} />);
    await screen.findByRole("button", { name: "Parfait" });

    fireEvent.click(
      within(openMenu("Parfait")).getByRole("button", { name: "Répondre" }),
    );
    expect(screen.getByText(`Réponse à ${peer.username}`)).toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "À samedi" } });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        peer.id,
        expect.objectContaining({ text: "À samedi", replyToId: reply.id }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("garde la conversation ouverte quand le message à supprimer a disparu", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [mine],
      nextCursor: null,
    });
    const remove = vi
      .spyOn(apiClient, "deletePrivateMessage")
      .mockRejectedValue(
        new ApiError("Message introuvable.", 404, "MESSAGE_NOT_FOUND"),
      );
    render(<FriendConversation myId="moi" peer={peer} />);
    await screen.findByRole("button", { name: mine.text });

    fireEvent.click(
      within(openMenu(mine.text)).getByRole("button", {
        name: "Supprimer pour tout le monde",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce message n’existe plus.",
    );
    expect(remove).toHaveBeenCalledWith(
      peer.id,
      mine.id,
      expect.any(AbortSignal),
    );
    expect(
      screen.getByRole("textbox", { name: "Ton message" }),
    ).toBeInTheDocument();
  });

  it("ferme la conversation si le suivi a été retiré pendant une modification", async () => {
    vi.spyOn(apiClient, "getPrivateMessages").mockResolvedValue({
      messages: [mine],
      nextCursor: null,
    });
    const edit = vi
      .spyOn(apiClient, "editPrivateMessage")
      .mockRejectedValue(new ApiError("Accès refusé", 403));
    render(<FriendConversation myId="moi" peer={peer} />);
    await screen.findByRole("button", { name: mine.text });

    fireEvent.click(
      within(openMenu(mine.text)).getByRole("button", { name: "Modifier" }),
    );
    const input = screen.getByRole("textbox", { name: "Ton message" });
    fireEvent.change(input, { target: { value: "Départ à 10 h" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la modification" }),
    );

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "suivre mutuellement",
      ),
    );
    expect(edit).toHaveBeenCalledWith(
      peer.id,
      mine.id,
      "Départ à 10 h",
      expect.any(AbortSignal),
    );
  });
});

describe("conversation individuelle en temps réel", () => {
  const LEA_ID = "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71";
  const lea: PublicPlayerDto = { ...peer, id: LEA_ID };

  it("relit sur un signal de Léa, affiche « Léa écrit… » et signale ma saisie", async () => {
    const feed = fakeMessageEvents();
    const load = vi
      .spyOn(apiClient, "getPrivateMessages")
      .mockResolvedValue({ messages: [first], nextCursor: null });
    const sendTyping = vi
      .spyOn(apiClient, "sendPrivateTyping")
      .mockResolvedValue(undefined);
    render(
      <feed.Provider connected>
        <FriendConversation myId="moi" peer={lea} />
      </feed.Provider>,
    );
    await screen.findByText("Sortie samedi ?");

    feed.emit({ type: "typing", groupId: LEA_ID, playerId: LEA_ID });
    expect(screen.queryByText("Léa écrit…")).not.toBeInTheDocument();
    feed.emit({ type: "typing", peerId: LEA_ID });
    expect(screen.getByText("Léa écrit…")).toBeInTheDocument();

    feed.emit({ type: "conversation", peerId: LEA_ID });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByRole("textbox", { name: "Ton message" }), {
      target: { value: "Salut" },
    });
    expect(sendTyping).toHaveBeenCalledWith(LEA_ID, expect.any(AbortSignal));
  });
});
