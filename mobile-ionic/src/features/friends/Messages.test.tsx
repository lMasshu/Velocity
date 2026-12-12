import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
  useLocation,
  useNavigate,
  type NavigateFunction,
} from "react-router-dom";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import {
  deferred,
  GROUP_ID,
  groupSummary,
  LEA,
} from "./groupChats/groupChatTestData";
import { MessageUnreadContext } from "../../data/messageUnread";
import { apiClient, type MessageInboxDto } from "../../services/apiClient";
import type {
  GroupChatSummaryDto,
  MessageUnreadCountsDto,
} from "../../services/groupChatsDto";
import { withAuth } from "../../test/authTestUtils";
import { fakeMessageEvents } from "../../test/fakeMessageEvents";
import Messages from "./Messages";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

const INBOX: MessageInboxDto = {
  conversations: [
    {
      peer: {
        id: LEA.id,
        username: LEA.username,
        avatarUrl: null,
        equippedFrame: null,
      },
      lastMessage: {
        id: "m-1",
        senderId: LEA.id,
        text: "Sortie au parc ?",
        createdAt: "2026-12-06T08:00:00.000Z",
        editedAt: null,
        deleted: false,
        replyTo: null,
      },
      unreadCount: 1,
    },
  ],
  nextCursor: null,
};

/** Navigation pilotée par le test ; la page reste montée, comme sous Ionic. */
const router: { navigate: NavigateFunction | null } = { navigate: null };

function AddressProbe() {
  router.navigate = useNavigate();
  const { pathname, search } = useLocation();
  return <output data-testid="adresse">{pathname + search}</output>;
}

function go(path: string) {
  act(() => {
    void router.navigate?.(path);
  });
}

function renderMessages(path = "/messages", unreadCount = 0) {
  const ui = (count: number) =>
    withAuth(
      <MessageUnreadContext.Provider
        value={{ unreadCount: count, refreshUnread: () => undefined }}
      >
        <MemoryRouter
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          initialEntries={[path]}
        >
          <Messages />
          <AddressProbe />
        </MemoryRouter>
      </MessageUnreadContext.Provider>,
    );
  const view = render(ui(unreadCount));
  return { ...view, setUnread: (count: number) => view.rerender(ui(count)) };
}

const address = () => screen.getByTestId("adresse");
const tab = (name: string) => screen.getByRole("tab", { name });

describe("écran Messages : onglets Conversations et Groupes", () => {
  let getInbox: MockInstance<typeof apiClient.getMessageInbox>;
  let getGroups: MockInstance<typeof apiClient.getGroupChats>;
  let getCounts: MockInstance<typeof apiClient.getUnreadMessageCounts>;

  beforeEach(() => {
    getInbox = vi.spyOn(apiClient, "getMessageInbox").mockResolvedValue(INBOX);
    getGroups = vi
      .spyOn(apiClient, "getGroupChats")
      .mockResolvedValue([groupSummary()]);
    getCounts = vi
      .spyOn(apiClient, "getUnreadMessageCounts")
      .mockResolvedValue({ unreadCount: 0, groupUnreadCount: 0 });
  });

  afterEach(() => {
    push.mockClear();
    vi.restoreAllMocks();
  });

  it("relit la boîte sur un signal de conversation ou une reconnexion du flux, pas sur un autre", async () => {
    const feed = fakeMessageEvents();
    render(
      withAuth(
        <feed.Provider connected>
          <MemoryRouter
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
            initialEntries={["/messages"]}
          >
            <Messages />
          </MemoryRouter>
        </feed.Provider>,
      ),
    );
    await screen.findByRole("list", { name: "Conversations" });
    expect(getInbox).toHaveBeenCalledTimes(1);

    feed.emit({ type: "typing", peerId: LEA.id });
    feed.emit({ type: "group", groupId: GROUP_ID });
    expect(getInbox).toHaveBeenCalledTimes(1);

    getInbox.mockResolvedValue({
      ...INBOX,
      conversations: [
        {
          ...INBOX.conversations[0],
          lastMessage: {
            ...INBOX.conversations[0].lastMessage,
            id: "m-2",
            text: "Je pars dans 10 minutes",
          },
        },
      ],
    });
    feed.emit({ type: "conversation", peerId: LEA.id });
    expect(
      await screen.findByText("Je pars dans 10 minutes"),
    ).toBeInTheDocument();
    expect(getInbox).toHaveBeenCalledTimes(2);

    feed.emit({ type: "connected" });
    await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(3));
  });

  it("ouvre les conversations par défaut, sans lire les groupes", async () => {
    const { container } = renderMessages();

    const list = await screen.findByRole("list", { name: "Conversations" });
    expect(within(list).getByRole("link")).toHaveAttribute(
      "href",
      `/amis/${LEA.id}/messages`,
    );
    expect(tab("Conversations")).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("tabpanel", { name: "Conversations" }),
    ).toContainElement(list);
    expect(container.querySelector("#messages-panel-groups")).toHaveAttribute(
      "hidden",
    );
    // Ionic déplace l'aria-label d'IonButton dans son shadow DOM : le bouton se lit par sa classe.
    expect(
      container.querySelector("ion-button.messages-create"),
    ).toHaveAttribute("router-link", "/messages/groupes/nouveau");
    expect(getGroups).not.toHaveBeenCalled();
  });

  it("garde les repères des scénarios Cypress uniques", async () => {
    const { container } = renderMessages();
    await screen.findByRole("list", { name: "Conversations" });

    // `[aria-label="Conversations"] a` ne doit viser que la liste, jamais l'onglet.
    expect(
      container.querySelectorAll('[aria-label="Conversations"]'),
    ).toHaveLength(1);
    expect(container.querySelector('[aria-label="Messages"]')).toBeNull();
    expect(
      screen.getByRole("tablist", { name: "Sections de la messagerie" }),
    ).toBeInTheDocument();
  });

  it("ouvre l'onglet Groupes demandé par l'adresse, sans lire les conversations", async () => {
    const { container } = renderMessages("/messages?onglet=groupes");

    const list = await screen.findByRole("list", { name: "Groupes" });
    expect(within(list).getByRole("link")).toHaveAttribute(
      "href",
      `/messages/groupes/${GROUP_ID}`,
    );
    expect(tab("Groupes")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Groupes" })).toContainElement(
      list,
    );
    // « Nouveau message » reste proposé et ramène à cet onglet.
    expect(
      container.querySelector("ion-button.messages-create"),
    ).toHaveAttribute(
      "router-link",
      "/messages/groupes/nouveau?onglet=groupes",
    );
    expect(getInbox).not.toHaveBeenCalled();
    expect(getGroups).toHaveBeenCalledTimes(1);
  });

  it("change d'onglet dans l'adresse en gardant le retour vers l'accueil", async () => {
    const user = userEvent.setup();
    renderMessages("/messages?boite=accueil");
    await screen.findByRole("list", { name: "Conversations" });

    await user.click(tab("Groupes"));

    await waitFor(() =>
      expect(address()).toHaveTextContent(
        "/messages?onglet=groupes&boite=accueil",
      ),
    );
    const list = await screen.findByRole("list", { name: "Groupes" });
    expect(within(list).getByRole("link")).toHaveAttribute(
      "href",
      `/messages/groupes/${GROUP_ID}?boite=accueil`,
    );
    expect(
      screen.getByRole("button", { name: "Retour à l’accueil" }),
    ).toBeInTheDocument();

    await user.click(tab("Conversations"));

    await waitFor(() =>
      expect(address()).toHaveTextContent("/messages?boite=accueil"),
    );
    // Revenu sur son onglet, la liste des conversations est relue.
    await waitFor(() => expect(getInbox).toHaveBeenCalledTimes(2));
  });

  it("change d'onglet au clavier", async () => {
    const user = userEvent.setup();
    renderMessages();
    await screen.findByRole("list", { name: "Conversations" });

    tab("Conversations").focus();
    await user.keyboard("{ArrowRight}");

    await waitFor(() =>
      expect(address()).toHaveTextContent("/messages?onglet=groupes"),
    );
    expect(tab("Groupes")).toHaveFocus();
    expect(tab("Groupes")).toHaveAttribute("aria-selected", "true");
  });

  it("affiche les non-lus de chaque onglet et les relit quand la pastille change", async () => {
    getCounts
      .mockResolvedValueOnce({ unreadCount: 1, groupUnreadCount: 3 })
      .mockResolvedValueOnce({ unreadCount: 1, groupUnreadCount: 4 });
    const { setUnread } = renderMessages("/messages", 4);

    expect(
      await screen.findByRole("tab", {
        name: "Conversations, 1 message non lu",
      }),
    ).toBeInTheDocument();
    expect(tab("Groupes, 3 messages non lus")).toBeInTheDocument();

    setUnread(5);

    expect(
      await screen.findByRole("tab", { name: "Groupes, 4 messages non lus" }),
    ).toBeInTheDocument();
    expect(getCounts).toHaveBeenCalledTimes(2);
  });

  it("ne demande pas les compteurs quand rien n'est non lu", async () => {
    renderMessages("/messages", 0);
    await screen.findByRole("list", { name: "Conversations" });

    expect(tab("Conversations")).toBeInTheDocument();
    expect(tab("Groupes")).toBeInTheDocument();
    expect(getCounts).not.toHaveBeenCalled();
  });

  it("garde son onglet en partant vers un groupe et relit la liste au retour", async () => {
    renderMessages("/messages?onglet=groupes&boite=accueil", 2);
    await screen.findByRole("list", { name: "Groupes" });
    await waitFor(() => expect(getCounts).toHaveBeenCalledTimes(1));

    go(`/messages/groupes/${GROUP_ID}?boite=accueil`);
    go("/accueil");

    // Quittée, la page garde son onglet et son retour pendant l'animation de sortie.
    expect(tab("Groupes")).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("button", { name: "Retour à l’accueil" }),
    ).toBeInTheDocument();
    expect(getGroups).toHaveBeenCalledTimes(1);
    expect(getCounts).toHaveBeenCalledTimes(1);

    go("/messages?onglet=groupes&boite=accueil");

    await waitFor(() => expect(getGroups).toHaveBeenCalledTimes(2));
    expect(getInbox).not.toHaveBeenCalled();
  });

  it("suit l'adresse au retour d'une conversation 1 à 1", async () => {
    renderMessages("/messages?onglet=groupes");
    await screen.findByRole("list", { name: "Groupes" });

    go(`/amis/${LEA.id}/messages`);
    go("/messages");

    await waitFor(() =>
      expect(tab("Conversations")).toHaveAttribute("aria-selected", "true"),
    );
    expect(
      await screen.findByRole("list", { name: "Conversations" }),
    ).toBeInTheDocument();
  });

  it("ne lit rien tant que la page n'est pas affichée", async () => {
    const pending = deferred<GroupChatSummaryDto[]>();
    getGroups.mockReturnValue(pending.promise);
    getCounts.mockResolvedValue({
      unreadCount: 1,
      groupUnreadCount: 2,
    } satisfies MessageUnreadCountsDto);
    renderMessages("/accueil", 3);

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(getInbox).not.toHaveBeenCalled();
    expect(getGroups).not.toHaveBeenCalled();
    expect(getCounts).not.toHaveBeenCalled();
  });
});
