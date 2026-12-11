import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiClient } from "../../../services/apiClient";
import type {
  GroupChatMessageDto,
  GroupChatTextMessageDto,
} from "../../../services/groupChatsDto";
import { fakeMessageEvents } from "../../../test/fakeMessageEvents";
import GroupConversation from "./GroupConversation";
import { GROUP_ID, HUGO, LEA, ME, OTHER_GROUP_ID } from "./groupChatTestData";

// Feuille d'actions et alerte Ionic rendues simplement (src/test/ionicOverlays.tsx).
vi.mock("@ionic/react", async (importOriginal) =>
  (await import("../../../test/ionicOverlays")).withSimpleOverlays(
    await importOriginal<typeof import("@ionic/react")>(),
  ),
);

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const ADDED: GroupChatMessageDto = {
  id: "m-added",
  type: "member_added",
  sender: LEA,
  text: null,
  target: HUGO,
  createdAt: minutesAgo(10),
};

function text(
  change: Partial<GroupChatTextMessageDto> & { id: string },
): GroupChatTextMessageDto {
  return {
    type: "text",
    sender: LEA,
    text: `Texte ${change.id}`,
    target: null,
    createdAt: minutesAgo(5),
    editedAt: null,
    deleted: false,
    replyTo: null,
    ...change,
  };
}

const FROM_LEA = text({ id: "m-lea", text: "Départ du parc à 9 h" });
const HUGO_REPLY = text({
  id: "m-hugo",
  sender: HUGO,
  text: "Je prends le vélo",
  createdAt: minutesAgo(4),
  replyTo: {
    id: FROM_LEA.id,
    sender: LEA,
    text: FROM_LEA.text,
    state: "visible",
  },
});
const HIDDEN_REPLY = text({
  id: "m-cache",
  sender: HUGO,
  text: "Comme la dernière fois",
  createdAt: minutesAgo(3),
  replyTo: { id: "m-ancien", sender: null, text: null, state: "unavailable" },
});

function renderConversation(messages: GroupChatMessageDto[]) {
  vi.spyOn(apiClient, "getGroupChatMessages").mockResolvedValue({
    messages,
    nextCursor: null,
  });
  const onUnavailable = vi.fn();
  render(
    <GroupConversation
      groupId={GROUP_ID}
      myId={ME.id}
      members={[LEA, HUGO]}
      onUnavailable={onUnavailable}
      onLatestEvent={() => undefined}
    />,
  );
  return onUnavailable;
}

beforeEach(() => {
  vi.spyOn(apiClient, "markGroupChatRead").mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("réponses dans une discussion de groupe", () => {
  it("cite le message auquel un membre répond, ou le dit indisponible", async () => {
    renderConversation([ADDED, FROM_LEA, HUGO_REPLY, HIDDEN_REPLY]);

    const reply = (
      await screen.findByRole("button", { name: HUGO_REPLY.text })
    ).closest("li");
    expect(reply).toHaveTextContent("Hugo a répondu à Lea");
    expect(reply).toHaveTextContent(FROM_LEA.text);
    expect(
      screen.getByRole("button", { name: HIDDEN_REPLY.text }).closest("li"),
    ).toHaveTextContent("Hugo a répondu à un messageMessage indisponible");

    // Un événement n'est pas une bulle : ni menu ni geste.
    const event = screen.getByText(/ajouté Hugo/);
    expect(event).toHaveClass("friend-chat-event");
    expect(event).not.toHaveAttribute("data-message-side");
    fireEvent.contextMenu(event);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("répond à un membre en envoyant la cible, texte normalisé", async () => {
    renderConversation([FROM_LEA]);
    const send = vi.spyOn(apiClient, "sendGroupChatMessage").mockResolvedValue(
      text({
        id: "m-me",
        sender: ME,
        text: "J’arrive",
        createdAt: minutesAgo(0),
      }),
    );

    fireEvent.contextMenu(
      await screen.findByRole("button", { name: FROM_LEA.text }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Répondre",
      }),
    );
    expect(screen.getByText("Réponse à Lea")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Ton message" }), {
      target: { value: "J’arrive\t" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        GROUP_ID,
        expect.objectContaining({ text: "J’arrive", replyToId: FROM_LEA.id }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("modifie et supprime mon message sans fermer la discussion sur un refus de message", async () => {
    const mine = text({
      id: "m-me",
      sender: ME,
      text: "Je serai là",
      createdAt: minutesAgo(1),
    });
    const onUnavailable = renderConversation([FROM_LEA, mine]);
    const edit = vi
      .spyOn(apiClient, "editGroupChatMessage")
      .mockRejectedValue(
        new ApiError("Ce message a été supprimé.", 409, "MESSAGE_DELETED"),
      );
    const remove = vi
      .spyOn(apiClient, "deleteGroupChatMessage")
      .mockRejectedValue(
        new ApiError("Message introuvable.", 404, "MESSAGE_NOT_FOUND"),
      );

    fireEvent.contextMenu(
      await screen.findByRole("button", { name: mine.text }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Modifier",
      }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Ton message" }), {
      target: { value: "Je serai là à 9 h" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer la modification" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce message a été supprimé.",
    );
    expect(edit).toHaveBeenCalledWith(
      GROUP_ID,
      mine.id,
      "Je serai là à 9 h",
      expect.any(AbortSignal),
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: mine.text }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Supprimer pour tout le monde",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ce message n’existe plus.",
      ),
    );
    expect(remove).toHaveBeenCalledWith(
      GROUP_ID,
      mine.id,
      expect.any(AbortSignal),
    );
    expect(onUnavailable).not.toHaveBeenCalled();
  });
});

describe("discussion de groupe en temps réel", () => {
  it("relit sur un signal de ce groupe, affiche qui écrit et signale ma saisie", async () => {
    const feed = fakeMessageEvents();
    const load = vi
      .spyOn(apiClient, "getGroupChatMessages")
      .mockResolvedValue({ messages: [FROM_LEA], nextCursor: null });
    const sendTyping = vi
      .spyOn(apiClient, "sendGroupChatTyping")
      .mockResolvedValue(undefined);
    render(
      <feed.Provider connected>
        <GroupConversation
          groupId={GROUP_ID}
          myId={ME.id}
          members={[LEA, HUGO]}
          onUnavailable={() => undefined}
          onLatestEvent={() => undefined}
        />
      </feed.Provider>,
    );
    await screen.findByText("Départ du parc à 9 h");
    expect(load).toHaveBeenCalledTimes(1);

    feed.emit({ type: "group", groupId: OTHER_GROUP_ID });
    feed.emit({ type: "conversation", peerId: LEA.id });
    expect(load).toHaveBeenCalledTimes(1);
    feed.emit({ type: "group", groupId: GROUP_ID.toUpperCase() });
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    // Hugo n'a rien écrit de la page chargée : son pseudo vient des membres du groupe.
    feed.emit({ type: "typing", groupId: OTHER_GROUP_ID, playerId: HUGO.id });
    expect(screen.queryByText("Hugo écrit…")).not.toBeInTheDocument();
    feed.emit({ type: "typing", groupId: GROUP_ID, playerId: HUGO.id });
    expect(screen.getByText("Hugo écrit…")).toHaveAttribute("role", "status");

    fireEvent.change(screen.getByRole("textbox", { name: "Ton message" }), {
      target: { value: "J’arrive" },
    });
    expect(sendTyping).toHaveBeenCalledWith(GROUP_ID, expect.any(AbortSignal));
  });
});
