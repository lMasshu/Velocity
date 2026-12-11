import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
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
  deferred,
  ELOISE,
  GROUP_ID,
  groupDetails,
  HUGO,
  LEA,
  mutualFriend,
  numberedFriends,
} from "./groupChatTestData";
import { apiClient, ApiError } from "../../../services/apiClient";
import {
  GROUP_CHAT_API_ERRORS,
  type GroupChatDetailsDto,
} from "../../../services/groupChatsDto";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import GroupChatCreate from "./GroupChatCreate";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

/** Amis réciproques dans l'ordre de l'API (par pseudo). */
const FRIENDS = [ELOISE, HUGO, LEA].map(mutualFriend);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Navigation pilotée par le test ; la page reste montée, comme sous Ionic. */
const router: { navigate: NavigateFunction | null } = { navigate: null };

function NavigationProbe() {
  router.navigate = useNavigate();
  return null;
}

function renderCreate(path = "/messages/groupes/nouveau") {
  return render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[path]}
    >
      <GroupChatCreate />
      <NavigationProbe />
    </MemoryRouter>,
  );
}

const nameInput = () => screen.getByLabelText("Nom du groupe (facultatif)");
const submitButton = () =>
  screen.getByRole("button", {
    name: /^(Discuter|Créer le groupe|Création…)$/,
  });
const friendBox = (name: string) => screen.getByRole("checkbox", { name });
const alert = () => screen.getByRole("alert");

/** Amis cochés dans l'ordre donné, puis nom saisi s'il y en a un. */
async function fillForm(user: UserEvent, friends: string[], name?: string) {
  for (const friend of friends) await user.click(friendBox(friend));
  if (name !== undefined) await user.type(nameInput(), name);
}

describe("nouveau message", () => {
  let getFriends: MockInstance<typeof apiClient.getMutualFriends>;
  let create: MockInstance<typeof apiClient.createGroupChat>;

  /** Identifiants de création envoyés, dans l'ordre des appels. */
  const sentIds = () => create.mock.calls.map(([group]) => group.clientGroupId);

  beforeEach(() => {
    getFriends = vi
      .spyOn(apiClient, "getMutualFriends")
      .mockResolvedValue(FRIENDS);
    create = vi
      .spyOn(apiClient, "createGroupChat")
      .mockResolvedValue(groupDetails());
  });

  afterEach(() => {
    push.mockClear();
    vi.restoreAllMocks();
  });

  describe("affichage", () => {
    it("présente l'écran pendant le chargement des amis", () => {
      getFriends.mockReturnValue(deferred<TeamPlayerDto[]>().promise);
      renderCreate();

      expect(screen.getByText("Nouveau message")).toBeInTheDocument();
      expect(screen.queryByLabelText("Nom du groupe (facultatif)")).toBeNull();
      expect(screen.getByText("Chargement de tes amis")).toHaveAttribute(
        "role",
        "status",
      );
      expect(screen.getByText("Aucun ami choisi.")).toHaveAttribute(
        "role",
        "status",
      );
      expect(submitButton()).toHaveTextContent("Discuter");
      expect(submitButton()).toHaveAttribute("aria-disabled", "true");
      expect(submitButton()).toHaveAccessibleDescription(
        "Choisis au moins un ami.",
      );
    });

    it.each([
      [
        "Groupes",
        "/messages/groupes/nouveau?onglet=groupes&boite=accueil",
        "Retour aux groupes",
        "/messages?onglet=groupes&boite=accueil",
      ],
      [
        "Conversations",
        "/messages/groupes/nouveau?boite=accueil",
        "Retour aux conversations",
        "/messages?boite=accueil",
      ],
    ])(
      "ramène à l'onglet %s d'où il a été ouvert, en gardant le contexte de l'accueil",
      async (_tab, path, label, destination) => {
        const user = userEvent.setup();
        renderCreate(path);

        await user.click(screen.getByRole("button", { name: label }));

        expect(push).toHaveBeenCalledExactlyOnceWith(
          destination,
          "back",
          "replace",
        );
      },
    );

    it("explique comment avoir des amis réciproques quand il n'y en a aucun", async () => {
      getFriends.mockResolvedValue([]);
      renderCreate();

      expect(
        await screen.findByRole("heading", { name: "Aucun ami réciproque" }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/des joueurs que tu suis et qui te suivent/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Trouver des amis" }),
      ).toHaveAttribute("href", "/amis");
      expect(screen.queryByRole("button", { name: "Discuter" })).toBeNull();
    });

    it("propose d'écrire au seul ami réciproque et dit comment créer un groupe", async () => {
      const user = userEvent.setup();
      getFriends.mockResolvedValue([mutualFriend(LEA)]);
      renderCreate();

      expect(
        await screen.findByText(
          "Suis d’autres joueurs : dès qu’ils te suivent en retour, tu peux créer un groupe avec eux.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Trouver des amis" }),
      ).toHaveAttribute("href", "/amis");

      await fillForm(user, ["Lea"]);

      expect(screen.getByText("Conversation avec Lea.")).toBeInTheDocument();
      expect(submitButton()).toHaveTextContent("Discuter");
      expect(submitButton()).toHaveAttribute("aria-disabled", "false");
    });

    it("signale l'échec du chargement des amis et réessaie en gardant le focus dans la section", async () => {
      const user = userEvent.setup();
      getFriends
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce(FRIENDS);
      renderCreate();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de charger tes amis.",
      );
      await user.click(screen.getByRole("button", { name: "Réessayer" }));

      expect(
        screen.getByRole("region", { name: "À qui écrire ?" }),
      ).toHaveFocus();
      expect(await screen.findAllByRole("checkbox")).toHaveLength(3);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("ne lit rien tant que la page n'est pas affichée", () => {
      renderCreate("/messages");

      expect(getFriends).not.toHaveBeenCalled();
    });
  });

  describe("saisie", () => {
    it("propose la conversation avec un ami, puis un groupe à partir de deux", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");

      await user.click(friendBox("Hugo"));
      expect(screen.getByText("Conversation avec Hugo.")).toBeInTheDocument();
      expect(submitButton()).toHaveTextContent("Discuter");
      expect(submitButton()).toHaveAttribute("aria-disabled", "false");
      expect(submitButton()).not.toHaveAttribute("aria-describedby");
      expect(screen.queryByLabelText("Nom du groupe (facultatif)")).toBeNull();

      await user.click(friendBox("Lea"));
      expect(
        screen.getByText("2 amis choisis : groupe de 3 membres avec toi."),
      ).toBeInTheDocument();
      expect(submitButton()).toHaveTextContent("Créer le groupe");
      expect(submitButton()).toHaveAttribute("aria-disabled", "false");
      // Sans nom saisi, chacun verra les pseudos des autres : le champ propose mon titre.
      expect(nameInput()).toHaveAttribute("placeholder", "Hugo et Lea");
      expect(nameInput()).toHaveAccessibleDescription(
        "0 caractère sur 60 Sans nom, chaque membre voit les pseudos des autres. Tous pourront le nommer.",
      );

      await user.type(nameInput(), "Sortie");
      expect(screen.getByText("6/60")).toBeInTheDocument();

      await user.click(friendBox("Lea"));
      expect(submitButton()).toHaveTextContent("Discuter");
      expect(screen.queryByLabelText("Nom du groupe (facultatif)")).toBeNull();
    });

    it("compte les caractères comme l'API et refuse un nom trop long", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"]);

      // Bords retirés ; une émoticône compte pour un caractère.
      await user.type(nameInput(), "  🏃 Run  ");
      expect(screen.getByText("5/60")).toBeInTheDocument();
      expect(nameInput()).toHaveAttribute("aria-invalid", "false");

      fireEvent.change(nameInput(), { target: { value: "a".repeat(61) } });

      expect(screen.getByText("61/60")).toHaveAttribute("data-over", "true");
      expect(nameInput()).toHaveAttribute("aria-invalid", "true");
      expect(submitButton()).toHaveAccessibleDescription(
        "Raccourcis le nom : 60 caractères au plus.",
      );
    });

    it("refuse un caractère de contrôle dans le nom", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"]);

      fireEvent.change(nameInput(), {
        target: { value: `Sortie${String.fromCharCode(7)}` },
      });

      expect(nameInput()).toHaveAttribute("aria-invalid", "true");
      expect(submitButton()).toHaveAccessibleDescription(
        "Le nom contient un caractère non autorisé.",
      );
    });

    it("limite le choix à 24 amis", async () => {
      const user = userEvent.setup();
      const friends = numberedFriends(25);
      getFriends.mockResolvedValue(friends);
      renderCreate();
      await screen.findAllByRole("checkbox");

      for (const friend of friends.slice(0, 24)) {
        await user.click(friendBox(friend.username));
      }

      expect(
        screen.getByText(
          "24 amis choisis : groupe de 25 membres avec toi, le maximum.",
        ),
      ).toBeInTheDocument();
      expect(friendBox("Ami 25")).toBeDisabled();
      expect(friendBox("Ami 24")).toBeEnabled();
    });

    it("n'ouvre rien tant qu'aucun ami n'est choisi et garde le focus", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");

      await user.click(submitButton());

      expect(create).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
      expect(submitButton()).toHaveFocus();
    });
  });

  describe("ouverture", () => {
    it("ouvre la conversation privée avec un seul ami, à la place du nouveau message", async () => {
      const user = userEvent.setup();
      renderCreate("/messages/groupes/nouveau?boite=accueil");
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Lea"]);

      await user.click(submitButton());

      expect(push).toHaveBeenCalledExactlyOnceWith(
        `/amis/${LEA.id}/messages?boite=accueil`,
        "forward",
        "replace",
      );
      expect(create).not.toHaveBeenCalled();
      expect(screen.getByText("Aucun ami choisi.")).toBeInTheDocument();
    });

    it("crée le groupe puis ouvre sa discussion à la place du nouveau message", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Lea", "Éloïse"], "  Sortie du dimanche ");

      await user.click(submitButton());

      await waitFor(() =>
        expect(push).toHaveBeenCalledExactlyOnceWith(
          `/messages/groupes/${GROUP_ID}`,
          "forward",
          "replace",
        ),
      );
      // Nom sans ses bords, amis dans l'ordre du choix.
      expect(create).toHaveBeenCalledExactlyOnceWith({
        clientGroupId: expect.stringMatching(UUID),
        name: "Sortie du dimanche",
        memberIds: [LEA.id, ELOISE.id],
      });
      expect(screen.getByText("Aucun ami choisi.")).toBeInTheDocument();
    });

    it("crée le groupe avec la touche Entrée du champ du nom", async () => {
      // Clavier ouvert sur un téléphone, il cache le bouton « Créer le groupe ».
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Lea", "Éloïse"], "Sortie du dimanche");
      expect(nameInput()).toHaveAttribute("enterkeyhint", "go");

      await user.type(nameInput(), "{Enter}");

      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledExactlyOnceWith({
        clientGroupId: expect.stringMatching(UUID),
        name: "Sortie du dimanche",
        memberIds: [LEA.id, ELOISE.id],
      });
    });

    it("ne crée rien avec Entrée pendant une saisie composée ou avec un nom refusé", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Lea", "Éloïse"], "Sortie");

      fireEvent.keyDown(nameInput(), { key: "Enter", isComposing: true });
      fireEvent.keyDown(nameInput(), { key: "Enter", keyCode: 229 });
      await user.clear(nameInput());
      await user.type(nameInput(), "x".repeat(61));
      await user.type(nameInput(), "{Enter}");

      expect(create).not.toHaveBeenCalled();
    });

    it("crée le groupe sans nom quand aucun nom n'est saisi", async () => {
      const user = userEvent.setup();
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Lea", "Hugo", "Éloïse"]);

      await user.click(submitButton());

      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      expect(create).toHaveBeenCalledExactlyOnceWith({
        clientGroupId: expect.stringMatching(UUID),
        name: null,
        memberIds: [LEA.id, HUGO.id, ELOISE.id],
      });
    });

    it("garde le contexte de l'accueil jusqu'à la discussion créée", async () => {
      const user = userEvent.setup();
      renderCreate("/messages/groupes/nouveau?boite=accueil");
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());

      await waitFor(() =>
        expect(push).toHaveBeenCalledWith(
          `/messages/groupes/${GROUP_ID}?boite=accueil`,
          "forward",
          "replace",
        ),
      );
    });

    it("annonce la création en cours et ignore un second appui", async () => {
      const user = userEvent.setup();
      const pending = deferred<GroupChatDetailsDto>();
      create.mockReturnValue(pending.promise);
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());
      expect(submitButton()).toHaveTextContent("Création…");
      expect(submitButton()).toHaveAttribute("aria-disabled", "true");
      expect(submitButton()).toHaveFocus();

      await user.click(submitButton());
      expect(create).toHaveBeenCalledTimes(1);

      await act(async () => pending.resolve(groupDetails()));
      expect(push).toHaveBeenCalledTimes(1);
    });

    it("réessaie avec le même identifiant après une panne, un 5xx ou un 429", async () => {
      const user = userEvent.setup();
      create
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockRejectedValueOnce(new ApiError("Service Unavailable", 503))
        .mockRejectedValueOnce(
          new ApiError("Rate limit exceeded, retry in 1 minute", 429),
        );
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de créer le groupe. Réessaie.",
      );
      expect(submitButton()).toHaveFocus();

      await user.click(submitButton());
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de créer le groupe. Réessaie.",
      );

      await user.click(submitButton());
      await waitFor(() =>
        expect(alert()).toHaveTextContent(
          "Trop de demandes en peu de temps. Réessaie plus tard.",
        ),
      );

      await user.click(submitButton());
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

      const ids = sentIds();
      expect(ids).toHaveLength(4);
      expect(new Set(ids).size).toBe(1);
    });

    it("tire un nouvel identifiant quand le contenu change, puis après une création", async () => {
      const user = userEvent.setup();
      create.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());
      await screen.findByRole("alert");

      // Modifier le nom efface l'erreur et change le contenu.
      await user.type(nameInput(), "s");
      expect(screen.queryByRole("alert")).toBeNull();
      await user.click(submitButton());
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

      // Même contenu après une création réussie : un autre groupe.
      await fillForm(user, ["Hugo", "Lea"], "Sorties");
      await user.click(submitButton());
      await waitFor(() => expect(push).toHaveBeenCalledTimes(2));

      const [first, second, third] = sentIds();
      expect(second).not.toBe(first);
      expect(third).not.toBe(second);
      expect(create.mock.calls[1][0].name).toBe("Sorties");
      expect(create.mock.calls[2][0].name).toBe("Sorties");
    });

    it("tire un nouvel identifiant après un conflit de création", async () => {
      const user = userEvent.setup();
      create.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.creationConflict, 409),
      );
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Ce groupe a déjà été créé : retrouve-le dans tes groupes.",
      );

      await user.click(submitButton());
      await waitFor(() => expect(push).toHaveBeenCalledTimes(1));

      const [first, second] = sentIds();
      expect(second).not.toBe(first);
    });

    it.each([
      [
        "n'est plus un ami réciproque",
        new ApiError(GROUP_CHAT_API_ERRORS.notMutualFriend, 403),
        "Un des amis choisis n’est plus un ami réciproque. Vérifie ta sélection.",
      ],
      [
        "n'est plus disponible",
        new ApiError(GROUP_CHAT_API_ERRORS.playerNotFound, 404),
        "Un des amis choisis n’est plus disponible. Vérifie ta sélection.",
      ],
    ])(
      "relit les amis quand un ami choisi %s",
      async (_case, refusal, message) => {
        const user = userEvent.setup();
        getFriends
          .mockResolvedValueOnce(FRIENDS)
          .mockResolvedValueOnce([ELOISE, LEA].map(mutualFriend));
        create.mockRejectedValueOnce(refusal);
        renderCreate();
        await screen.findAllByRole("checkbox");
        await fillForm(user, ["Hugo", "Lea"], "Sortie");

        await user.click(submitButton());

        expect(await screen.findByRole("alert")).toHaveTextContent(message);
        await waitFor(() =>
          expect(screen.queryByRole("checkbox", { name: "Hugo" })).toBeNull(),
        );
        expect(getFriends).toHaveBeenCalledTimes(2);
        // Il ne reste qu'un ami : le bouton ouvre la conversation privée.
        expect(screen.getByText("Conversation avec Lea.")).toBeInTheDocument();
        expect(submitButton()).toHaveTextContent("Discuter");
      },
    );

    it.each([
      [
        new ApiError(
          "Choisis un nom de 1 à 60 caractères et de 2 à 24 amis.",
          400,
        ),
        "Choisis un nom de 1 à 60 caractères et de 2 à 24 amis.",
      ],
      [
        new ApiError(GROUP_CHAT_API_ERRORS.creatorGroupLimit, 409),
        "Tu fais déjà partie de 100 groupes. Quittes-en un pour en créer un autre.",
      ],
      [
        new ApiError(GROUP_CHAT_API_ERRORS.memberGroupLimit, 409),
        "Un des amis choisis fait déjà partie de 100 groupes.",
      ],
    ])("affiche le refus %s au tutoiement", async (refusal, message) => {
      const user = userEvent.setup();
      create.mockRejectedValueOnce(refusal);
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");

      await user.click(submitButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(push).not.toHaveBeenCalled();
      expect(submitButton()).toHaveFocus();
    });

    it("n'ouvre pas le groupe créé si le joueur a quitté la page", async () => {
      const user = userEvent.setup();
      const pending = deferred<GroupChatDetailsDto>();
      create.mockReturnValue(pending.promise);
      renderCreate();
      await screen.findAllByRole("checkbox");
      await fillForm(user, ["Hugo", "Lea"], "Sortie");
      await user.click(submitButton());

      act(() => {
        void router.navigate?.("/messages?onglet=groupes");
      });
      await act(async () => pending.resolve(groupDetails()));

      expect(push).not.toHaveBeenCalled();
      expect(screen.getByText("Aucun ami choisi.")).toBeInTheDocument();
    });
  });
});
