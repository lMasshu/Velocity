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
import FriendConversation from "./FriendConversation";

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
};
const second: PrivateMessageDto = {
  id: "second",
  senderId: peer.id,
  text: "Oui, au parc !",
  createdAt: "2026-11-30T10:01:00.000Z",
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
    expect(within(items[0]).getByText("Toi")).toHaveClass("friend-chat-author");
    expect(within(items[1]).getByText(peer.username)).toHaveClass(
      "friend-chat-author",
    );
    await waitFor(() =>
      expect(apiClient.markPrivateMessagesRead).toHaveBeenCalledWith(
        peer.id,
        second.id,
        expect.any(AbortSignal),
      ),
    );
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
    // Pendant l'envoi : lecture seule, jamais désactivé (le clavier mobile se refermerait).
    expect(input).toHaveAttribute("readonly");
    expect(input).not.toBeDisabled();

    confirmSend();
    await waitFor(() => expect(input).toHaveValue(""));
    expect(input).toHaveFocus();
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
