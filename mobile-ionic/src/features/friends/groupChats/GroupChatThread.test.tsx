import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  MemoryRouter,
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
  GROUP_ID,
  groupDetails,
  HUGO,
  LEA,
  ME,
  mutualFriend,
  NBSP,
  SAM,
} from "./groupChatTestData";
import {
  pushMessageEvent,
  type PushMessage,
} from "../../../services/androidPush";
import { ApiError, apiClient } from "../../../services/apiClient";
import {
  GROUP_CHAT_API_ERRORS,
  type GroupChatDetailsDto,
  type GroupChatMessageDto,
  type GroupChatTextMessageDto,
} from "../../../services/groupChatsDto";
import { withAuth } from "../../../test/authTestUtils";
import GroupChatThread from "./GroupChatThread";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

/*
 * Les noms accessibles gardent les espaces insécables (« 3 membres ») : leurs attentes les
 * écrivent avec NBSP. Les recherches par texte, elles, les ramènent à des espaces.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const JOINED_AT = "2026-12-06T08:00:00.000Z";

/** Vu par le lecteur : lui en tête, puis Hugo et Lea, par pseudo. */
const DETAILS: GroupChatDetailsDto = groupDetails({
  members: [ME, HUGO, LEA].map((player) => ({
    player: mutualFriend(player),
    joinedAt: JOINED_AT,
    isMe: player.id === ME.id,
  })),
});

const CREATED: GroupChatMessageDto = {
  id: "m-created",
  type: "created",
  sender: LEA,
  text: "Sortie du dimanche",
  target: null,
  createdAt: "2026-12-06T08:00:00.000Z",
};
const ADDED: GroupChatMessageDto = {
  id: "m-added",
  type: "member_added",
  sender: LEA,
  text: null,
  target: HUGO,
  createdAt: "2026-12-06T08:01:00.000Z",
};
const FROM_LEA: GroupChatTextMessageDto = {
  id: "m-lea",
  type: "text",
  sender: LEA,
  text: "Départ du parc à 9 h",
  target: null,
  createdAt: "2026-12-06T08:02:00.000Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};
const LEFT: GroupChatMessageDto = {
  id: "m-left",
  type: "member_left",
  sender: SAM,
  text: null,
  target: null,
  createdAt: "2026-12-06T08:03:00.000Z",
};
const RENAMED: GroupChatMessageDto = {
  id: "m-renamed",
  type: "renamed",
  sender: HUGO,
  text: "Sortie du lundi",
  target: null,
  createdAt: "2026-12-06T08:04:00.000Z",
};
const FROM_ME: GroupChatTextMessageDto = {
  id: "m-me",
  type: "text",
  sender: ME,
  text: "J’arrive !",
  target: null,
  createdAt: "2026-12-06T08:05:00.000Z",
  editedAt: null,
  deleted: false,
  replyTo: null,
};

const PATH = `/messages/groupes/${GROUP_ID}`;
const HOME_PATH = `${PATH}?boite=accueil`;

/** Navigation pilotée par le test ; la page reste montée, comme sous Ionic. */
const router: { navigate: NavigateFunction | null } = { navigate: null };

function NavigationProbe() {
  router.navigate = useNavigate();
  return null;
}

function renderAt(path: string) {
  return render(
    withAuth(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[path]}
      >
        <GroupChatThread />
        <NavigationProbe />
      </MemoryRouter>,
    ),
  );
}

/** Titre de l'en-tête, lien vers les infos, une fois le détail du groupe reçu. */
const headerLink = (name: string, members: number) =>
  screen.findByRole("link", {
    name: `Infos du groupe ${name}, ${members}${NBSP}membres`,
  });

const history = () => screen.findByRole("list", { name: "Messages du groupe" });

const draftInput = () => screen.findByRole("textbox", { name: "Ton message" });

/** Relève de la discussion déclenchée sans attendre les 5 s du minuteur. */
function refreshNow() {
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
}

describe("discussion d'un groupe", () => {
  let getDetails: MockInstance<typeof apiClient.getGroupChat>;
  let getMessages: MockInstance<typeof apiClient.getGroupChatMessages>;
  let send: MockInstance<typeof apiClient.sendGroupChatMessage>;
  let markRead: MockInstance<typeof apiClient.markGroupChatRead>;

  beforeEach(() => {
    getDetails = vi.spyOn(apiClient, "getGroupChat").mockResolvedValue(DETAILS);
    getMessages = vi
      .spyOn(apiClient, "getGroupChatMessages")
      .mockResolvedValue({ messages: [CREATED, FROM_LEA], nextCursor: null });
    send = vi
      .spyOn(apiClient, "sendGroupChatMessage")
      .mockResolvedValue(FROM_ME);
    markRead = vi
      .spyOn(apiClient, "markGroupChatRead")
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    push.mockClear();
    vi.restoreAllMocks();
  });

  describe("en-tête", () => {
    it("donne le nom du groupe et ses membres, avec l'accès aux infos", async () => {
      renderAt(HOME_PATH);

      const title = await headerLink("Sortie du dimanche", 3);
      const infos = `/messages/groupes/${GROUP_ID}/infos?boite=accueil`;
      expect(title).toHaveAttribute("href", infos);
      expect(title).toHaveTextContent("Sortie du dimanche3 membres");
      expect(
        screen.getByRole("link", { name: "Infos du groupe" }),
      ).toHaveAttribute("href", infos);
      expect(getDetails).toHaveBeenCalledWith(
        GROUP_ID,
        expect.any(AbortSignal),
      );
    });

    it("affiche « Groupe » tant que le détail n'est pas reçu et ramène à l'onglet Groupes", async () => {
      const user = userEvent.setup();
      getDetails.mockRejectedValue(new TypeError("réseau inaccessible"));
      renderAt(PATH);

      await history();
      expect(screen.getByText("Groupe")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Infos du groupe" }),
      ).toHaveAttribute("href", `/messages/groupes/${GROUP_ID}/infos`);
      await user.click(
        screen.getByRole("button", { name: "Retour aux groupes" }),
      );

      expect(push).toHaveBeenCalledExactlyOnceWith(
        "/messages?onglet=groupes",
        "back",
        "replace",
      );
    });

    it("garde le contexte de l'accueil au retour", async () => {
      const user = userEvent.setup();
      renderAt(HOME_PATH);

      await headerLink("Sortie du dimanche", 3);
      await user.click(
        screen.getByRole("button", { name: "Retour aux groupes" }),
      );

      expect(push).toHaveBeenCalledExactlyOnceWith(
        "/messages?onglet=groupes&boite=accueil",
        "back",
        "replace",
      );
    });

    it("relit le nom et les membres à l'arrivée d'un événement", async () => {
      renderAt(PATH);
      await headerLink("Sortie du dimanche", 3);

      getDetails.mockResolvedValue({ ...DETAILS, name: "Sortie du lundi" });
      getMessages.mockResolvedValue({
        messages: [CREATED, FROM_LEA, RENAMED],
        nextCursor: null,
      });
      refreshNow();

      expect(await headerLink("Sortie du lundi", 3)).toBeInTheDocument();
      expect(
        screen.getByText("Hugo a renommé le groupe « Sortie du lundi »"),
      ).toBeInTheDocument();
    });
  });

  describe("historique", () => {
    it("signe les bulles reçues et centre les événements du groupe", async () => {
      getMessages.mockResolvedValue({
        messages: [CREATED, ADDED, FROM_LEA, LEFT, RENAMED, FROM_ME],
        nextCursor: null,
      });
      renderAt(PATH);

      const items = within(await history()).getAllByRole("listitem");
      expect(items.map((item) => item.textContent)).toEqual([
        `Lea a créé le groupe «${NBSP}Sortie du dimanche${NBSP}»`,
        "Lea a ajouté Hugo",
        expect.stringContaining(FROM_LEA.text),
        "Sam a quitté le groupe",
        `Hugo a renommé le groupe «${NBSP}Sortie du lundi${NBSP}»`,
        expect.stringContaining(FROM_ME.text),
      ]);
      for (const index of [0, 1, 3, 4]) {
        expect(items[index]).toHaveClass("friend-chat-event");
      }

      expect(items[2]).toHaveAttribute("data-message-side", "received");
      expect(within(items[2]).getByText("Lea")).toHaveClass(
        "friend-chat-author",
      );
      expect(items[2].querySelector(".friend-chat-avatar")).toHaveTextContent(
        "L",
      );
      expect(items[5]).toHaveAttribute("data-message-side", "own");
      // Comme sur Instagram, mon pseudo n'apparaît pas au-dessus de mes bulles.
      expect(within(items[5]).getByText("Toi")).toHaveClass(
        "sq-visually-hidden",
      );
      expect(items[5].querySelector(".friend-chat-avatar")).toBeNull();
      expect(
        screen.queryByText("Écris un premier message au groupe."),
      ).toBeNull();
    });

    it("avance le repère de lecture jusqu'au dernier message", async () => {
      renderAt(PATH);

      await waitFor(() =>
        expect(markRead).toHaveBeenCalledWith(
          GROUP_ID,
          FROM_LEA.id,
          expect.any(AbortSignal),
        ),
      );
    });

    it("présente une discussion neuve au-dessus de sa création, avec les autres membres", async () => {
      getMessages.mockResolvedValue({ messages: [CREATED], nextCursor: null });
      renderAt(PATH);

      expect(
        await screen.findByText("Écris un premier message au groupe."),
      ).toBeInTheDocument();
      expect(within(await history()).getByRole("listitem")).toHaveClass(
        "friend-chat-event",
      );
      await waitFor(() =>
        expect(
          document.querySelector(".friend-chat-empty .group-chat-avatars"),
        ).toHaveAttribute("data-count", "2"),
      );
    });

    it("ne relit pas la discussion à l'arrivée d'une notification push", async () => {
      renderAt(PATH);
      await history();
      const reads = getMessages.mock.calls.length;

      const detail: PushMessage = { peerId: LEA.id, displayed: false };
      act(() => {
        window.dispatchEvent(new CustomEvent(pushMessageEvent, { detail }));
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(getMessages).toHaveBeenCalledTimes(reads);
    });

    it("ne garde la discussion montée que sur la page affichée", async () => {
      renderAt(PATH);
      await draftInput();

      act(() => {
        void router.navigate?.(`/messages/groupes/${GROUP_ID}/infos`);
      });

      expect(screen.queryByRole("textbox", { name: "Ton message" })).toBeNull();
      expect(
        screen.getByRole("button", { name: "Retour aux groupes" }),
      ).toBeInTheDocument();
    });
  });

  describe("envoi", () => {
    it("envoie le texte tel que l'API l'enregistrera, puis vide le champ", async () => {
      renderAt(PATH);
      const input = await draftInput();

      fireEvent.change(input, {
        target: { value: "  On part\tà 9 h\r\nau parc  " },
      });
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

      await waitFor(() => expect(input).toHaveValue(""));
      expect(send).toHaveBeenCalledExactlyOnceWith(
        GROUP_ID,
        {
          clientMessageId: expect.stringMatching(UUID),
          text: "On part à 9 h\nau parc",
        },
        expect.any(AbortSignal),
      );
    });

    it("garde le brouillon d'un message refusé et en tire un nouvel identifiant", async () => {
      send.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.messageConflict, 409),
      );
      renderAt(PATH);
      const input = await draftInput();

      fireEvent.change(input, { target: { value: "Salut" } });
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ce message ne peut pas être envoyé. Modifie-le puis réessaie.",
      );
      expect(input).toHaveValue("Salut");

      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));
      await waitFor(() => expect(input).toHaveValue(""));
      const [first, second] = send.mock.calls.map(([, message]) => message);
      expect(second.clientMessageId).not.toBe(first.clientMessageId);
    });

    it("refuse sans appel un message que l'API refuserait", async () => {
      renderAt(PATH);
      const input = await draftInput();

      fireEvent.change(input, { target: { value: "Bonjour\u0007" } });
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ce message contient un caractère non autorisé. Modifie-le puis réessaie.",
      );
      expect(send).not.toHaveBeenCalled();
    });

    it("garde le même identifiant pour réessayer après une panne", async () => {
      send.mockRejectedValueOnce(new ApiError("Service Unavailable", 503));
      renderAt(PATH);
      const input = await draftInput();

      fireEvent.change(input, { target: { value: "Salut" } });
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Réessayer l’envoi" }),
      );

      await waitFor(() => expect(input).toHaveValue(""));
      expect(send.mock.calls[1][1]).toEqual(send.mock.calls[0][1]);
    });
  });

  describe("discussion disparue", () => {
    const gone = () => new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404);

    async function expectUnavailableScreen() {
      expect(
        await screen.findByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ce groupe n’existe plus, ou tu n’en fais plus partie.",
      );
      expect(screen.queryByRole("textbox", { name: "Ton message" })).toBeNull();
      expect(
        screen.queryByRole("link", { name: /^Infos du groupe/ }),
      ).toBeNull();
      expect(screen.getByText("Groupe")).toBeInTheDocument();
    }

    it("remplace la discussion par un écran clair qui ramène aux groupes", async () => {
      const user = userEvent.setup();
      getMessages.mockRejectedValue(gone());
      renderAt(HOME_PATH);

      await expectUnavailableScreen();
      await user.click(
        screen.getByRole("button", { name: "Voir mes groupes" }),
      );

      expect(push).toHaveBeenCalledExactlyOnceWith(
        "/messages?onglet=groupes&boite=accueil",
        "back",
        "replace",
      );
    });

    it("arrête la relève une fois la discussion fermée", async () => {
      getMessages.mockRejectedValue(gone());
      renderAt(PATH);
      await expectUnavailableScreen();
      // L'écran s'affiche avant que React ne détache les écouteurs de la discussion démontée.
      await act(async () => {});
      const reads = getMessages.mock.calls.length;

      refreshNow();

      expect(getMessages).toHaveBeenCalledTimes(reads);
    });

    it("ferme la discussion quand le détail du groupe répond 404", async () => {
      getDetails.mockRejectedValue(gone());
      renderAt(PATH);

      await expectUnavailableScreen();
    });

    it("ferme la discussion quand l'envoi répond 404", async () => {
      send.mockRejectedValue(gone());
      renderAt(PATH);
      const input = await draftInput();

      fireEvent.change(input, { target: { value: "Salut" } });
      fireEvent.click(screen.getByRole("button", { name: "Envoyer" }));

      await expectUnavailableScreen();
    });

    it("garde la discussion ouverte quand seul le repère de lecture répond 404", async () => {
      markRead.mockRejectedValue(
        new ApiError(GROUP_CHAT_API_ERRORS.messageNotFound, 404),
      );
      renderAt(PATH);

      await waitFor(() => expect(markRead).toHaveBeenCalled());
      expect(await draftInput()).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Discussion introuvable" }),
      ).toBeNull();
    });

    it("relit une discussion fermée au retour sur la page, après un nouvel ajout", async () => {
      getMessages.mockRejectedValueOnce(gone());
      renderAt(PATH);
      await expectUnavailableScreen();

      act(() => {
        void router.navigate?.("/messages?onglet=groupes");
      });
      act(() => {
        void router.navigate?.(PATH);
      });

      expect(await draftInput()).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Discussion introuvable" }),
      ).toBeNull();
    });

    it("écarte une adresse mal formée sans rien demander à l'API", () => {
      renderAt("/messages/groupes/pas-un-groupe");

      expect(
        screen.getByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
      expect(getDetails).not.toHaveBeenCalled();
      expect(getMessages).not.toHaveBeenCalled();
    });
  });
});
