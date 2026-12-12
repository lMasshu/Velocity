import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageUnreadContext } from "../../../data/messageUnread";
import { apiClient } from "../../../services/apiClient";
import { fakeMessageEvents } from "../../../test/fakeMessageEvents";
import type { GroupChatSummaryDto } from "../../../services/groupChatsDto";
import GroupChatList from "./GroupChatList";
import {
  deferred,
  ELOISE,
  GROUP_ID,
  groupSummary,
  HUGO,
  LEA,
  ME,
  OTHER_GROUP_ID,
} from "./groupChatTestData";

function listUi({
  active = true,
  fromHome = false,
  unreadCount = 0,
}: {
  active?: boolean;
  fromHome?: boolean;
  unreadCount?: number;
} = {}) {
  return (
    <MessageUnreadContext.Provider
      value={{ unreadCount, refreshUnread: () => undefined }}
    >
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <GroupChatList active={active} myId={ME.id} fromHome={fromHome} />
      </MemoryRouter>
    </MessageUnreadContext.Provider>
  );
}

/** Réponses successives de la liste ; au-delà, une lecture qui ne répond jamais. */
function mockGroups(...responses: (GroupChatSummaryDto[] | Error)[]) {
  const getGroupChats = vi
    .spyOn(apiClient, "getGroupChats")
    .mockReturnValue(deferred<GroupChatSummaryDto[]>().promise);
  for (const response of responses) {
    if (response instanceof Error)
      getGroupChats.mockRejectedValueOnce(response);
    else getGroupChats.mockResolvedValueOnce(response);
  }
  return getGroupChats;
}

describe("liste des groupes de l'écran Messages", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("annonce le chargement avec des lignes fantômes", () => {
    vi.spyOn(apiClient, "getGroupChats").mockReturnValue(
      deferred<GroupChatSummaryDto[]>().promise,
    );
    render(listUi());

    expect(screen.getByRole("status")).toHaveTextContent(
      "Chargement des groupes",
    );
    expect(
      screen.getByRole("link", { name: "Créer un groupe" }),
    ).toHaveAttribute("href", "/messages/groupes/nouveau?onglet=groupes");
  });

  it("présente chaque groupe : nom, membres, dernier message, heure et non-lus", async () => {
    mockGroups([
      groupSummary(),
      groupSummary({
        id: OTHER_GROUP_ID,
        name: "Fractionné du mardi",
        memberCount: 1,
        members: [],
        lastMessage: null,
        unreadCount: 0,
      }),
    ]);
    render(listUi({ fromHome: true }));

    const list = await screen.findByRole("list", { name: "Groupes" });
    const [first, second] = within(list).getAllByRole("link");

    expect(first).toHaveAttribute(
      "href",
      `/messages/groupes/${GROUP_ID}?boite=accueil`,
    );
    expect(first).toHaveClass("message-thread-unread");
    expect(first).toHaveTextContent("Sortie du dimanche");
    expect(first).toHaveTextContent("4 membres");
    expect(first).toHaveTextContent("Lea : Départ du parc à 9 h");
    expect(first.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-12-06T08:12:31.402Z",
    );
    expect(within(first).getByText("2 messages non lus")).toHaveClass(
      "sq-visually-hidden",
    );
    // Trois avatars au plus, décoratifs.
    expect(
      first.querySelectorAll(".group-chat-avatars .group-chat-avatar"),
    ).toHaveLength(3);

    expect(second).toHaveAttribute(
      "href",
      `/messages/groupes/${OTHER_GROUP_ID}?boite=accueil`,
    );
    expect(second).not.toHaveClass("message-thread-unread");
    expect(second).toHaveTextContent("1 membre");
    expect(second).toHaveTextContent("Aucun message pour le moment");
    expect(second.querySelector("time")).toBeNull();
    expect(second.querySelector(".group-chat-avatar.is-icon")).not.toBeNull();
  });

  it("titre un groupe sans nom avec les autres membres que je vois", async () => {
    mockGroups([
      groupSummary({
        name: null,
        memberCount: 5,
        members: [ELOISE, HUGO, LEA],
        lastMessage: {
          id: "e-1",
          type: "created",
          sender: LEA,
          text: null,
          target: null,
          createdAt: "2026-12-06T08:00:00.000Z",
        },
      }),
    ]);
    render(listUi());

    const list = await screen.findByRole("list", { name: "Groupes" });
    const row = within(list).getByRole("link");
    expect(row).toHaveTextContent("Éloïse, Hugo, Lea et 1 autre");
    expect(row).toHaveTextContent("Lea a créé le groupe");
  });

  it("résume un événement et nomme le lecteur « Toi »", async () => {
    mockGroups([
      groupSummary({
        lastMessage: {
          id: "e-1",
          type: "member_added",
          sender: ME,
          text: null,
          target: HUGO,
          createdAt: "2026-12-06T08:00:00.000Z",
        },
        unreadCount: 0,
      }),
      groupSummary({
        id: OTHER_GROUP_ID,
        lastMessage: {
          id: "m-2",
          type: "text",
          sender: ME,
          text: "J’arrive",
          target: null,
          createdAt: "2026-12-06T08:00:00.000Z",
          editedAt: null,
          deleted: false,
          replyTo: null,
        },
      }),
    ]);
    render(listUi());

    const list = await screen.findByRole("list", { name: "Groupes" });
    const [first, second] = within(list).getAllByRole("link");
    expect(first).toHaveTextContent("Tu as ajouté Hugo");
    expect(second).toHaveTextContent("Toi : J’arrive");
  });

  it("explique les groupes et propose d'en créer un quand il n'y en a aucun", async () => {
    mockGroups([]);
    render(listUi({ fromHome: true }));

    expect(
      await screen.findByRole("heading", { name: "Aucun groupe" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Un groupe réunit jusqu’à 25 personnes/),
    ).toBeInTheDocument();
    const create = screen.getByRole("link", { name: "Créer un groupe" });
    expect(create).toHaveAttribute(
      "href",
      "/messages/groupes/nouveau?onglet=groupes&boite=accueil",
    );
    // Un seul lien de création : celui de l'état vide.
    expect(
      screen.getAllByRole("link", { name: "Créer un groupe" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "Groupes" })).toBeNull();
  });

  it("signale un échec et réessaie en gardant le focus dans la liste", async () => {
    const user = userEvent.setup();
    const getGroupChats = mockGroups(new TypeError("Failed to fetch"), [
      groupSummary(),
    ]);
    const { container } = render(listUi());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger les groupes.",
    );
    await user.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(container.querySelector(".group-chat-panel")).toHaveFocus();
    expect(
      await screen.findByRole("list", { name: "Groupes" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(getGroupChats).toHaveBeenCalledTimes(2);
  });

  it("garde la liste affichée quand une relecture échoue", async () => {
    mockGroups([groupSummary()], new TypeError("Failed to fetch"));
    const { rerender } = render(listUi({ unreadCount: 0 }));
    await screen.findByRole("list", { name: "Groupes" });

    // Un nouveau non-lu relit la liste.
    rerender(listUi({ unreadCount: 1 }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible d’actualiser les groupes.",
    );
    expect(screen.getByRole("list", { name: "Groupes" })).toBeInTheDocument();
  });

  it("relit la liste au retour sur l'application", async () => {
    const getGroupChats = mockGroups([groupSummary()], [groupSummary()]);
    render(listUi());
    await screen.findByRole("list", { name: "Groupes" });

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    await waitFor(() => expect(getGroupChats).toHaveBeenCalledTimes(2));
  });

  it("relit la liste toutes les 30 secondes : un groupe où l'on m'ajoute apparaît sans non-lu", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const added = groupSummary({ id: OTHER_GROUP_ID, name: "Sortie vélo" });
      const getGroupChats = mockGroups(
        [groupSummary()],
        [groupSummary(), added],
      );
      render(listUi());
      await screen.findByRole("list", { name: "Groupes" });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      await waitFor(() => expect(getGroupChats).toHaveBeenCalledTimes(2));
      expect(await screen.findByText("Sortie vélo")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("relit la liste sur un signal de groupe ou de liste et à la reconnexion du flux", async () => {
    const feed = fakeMessageEvents();
    const added = groupSummary({ id: OTHER_GROUP_ID, name: "Sortie vélo" });
    const getGroupChats = mockGroups(
      [groupSummary()],
      [groupSummary(), added],
      [groupSummary(), added],
      [groupSummary(), added],
    );
    render(<feed.Provider connected>{listUi()}</feed.Provider>);
    await screen.findByRole("list", { name: "Groupes" });

    feed.emit({ type: "groups" });
    expect(await screen.findByText("Sortie vélo")).toBeInTheDocument();
    expect(getGroupChats).toHaveBeenCalledTimes(2);

    // Une conversation 1 à 1 ou « en train d'écrire » ne concernent pas la liste.
    feed.emit({ type: "conversation", peerId: LEA.id });
    feed.emit({ type: "typing", groupId: GROUP_ID, playerId: LEA.id });
    expect(getGroupChats).toHaveBeenCalledTimes(2);

    feed.emit({ type: "group", groupId: GROUP_ID });
    await waitFor(() => expect(getGroupChats).toHaveBeenCalledTimes(3));
    feed.emit({ type: "connected" });
    await waitFor(() => expect(getGroupChats).toHaveBeenCalledTimes(4));
  });

  it("n'écoute pas le flux tant que l'onglet Groupes n'est pas affiché", () => {
    const feed = fakeMessageEvents();
    mockGroups();
    render(<feed.Provider>{listUi({ active: false })}</feed.Provider>);
    expect(feed.listenerCount()).toBe(0);
  });

  it("ne lit rien tant que l'onglet Groupes n'est pas affiché", () => {
    const getGroupChats = mockGroups();
    render(listUi({ active: false }));

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });

    expect(getGroupChats).not.toHaveBeenCalled();
  });
});
