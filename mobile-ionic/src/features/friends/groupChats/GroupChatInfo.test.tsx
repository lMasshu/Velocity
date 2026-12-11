import { act, render, screen, waitFor, within } from "@testing-library/react";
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
  deferred,
  ELOISE,
  GROUP_ID,
  groupDetails,
  HUGO,
  LEA,
  ME,
  mutualFriend,
  NBSP,
  numberedFriends,
  SAM,
} from "./groupChatTestData";
import { ApiError, apiClient } from "../../../services/apiClient";
import {
  GROUP_CHAT_API_ERRORS,
  type GroupChatDetailsDto,
  type GroupChatMemberDto,
} from "../../../services/groupChatsDto";
import type { TeamPlayerDto } from "../../../services/teamsDto";
import GroupChatInfo from "./GroupChatInfo";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => {
  const actual = await load<typeof import("@ionic/react")>();
  const { ionOverlayMocks } = await import("../../teams/teamTestData");
  return { ...actual, ...ionOverlayMocks, useIonRouter: () => ({ push }) };
});

/*
 * Les noms et descriptions accessibles gardent les espaces insécables (« 3 membres ») :
 * leurs attentes les écrivent avec NBSP. Les recherches par texte les ramènent à des espaces.
 */

const JOINED_AT = "2026-12-06T08:00:00.000Z";

function member(player: TeamPlayerDto, isMe = false): GroupChatMemberDto {
  return { player, joinedAt: JOINED_AT, isMe };
}

/** Vu par le lecteur : lui en tête, puis Hugo et Lea (qui a renseigné son sport). */
const MEMBERS: GroupChatMemberDto[] = [
  member(mutualFriend(ME), true),
  member(mutualFriend(HUGO)),
  member({ ...mutualFriend(LEA), practicedSport: "trail" }),
];
const DETAILS: GroupChatDetailsDto = groupDetails({ members: MEMBERS });

/** Amis réciproques du lecteur, par pseudo : Hugo et Lea sont déjà membres. */
const FRIENDS = [ELOISE, HUGO, LEA, SAM].map(mutualFriend);

const INFO_PATH = `/messages/groupes/${GROUP_ID}/infos`;
const HOME_INFO_PATH = `${INFO_PATH}?boite=accueil`;

/** Navigation pilotée par le test ; la page reste montée, comme sous Ionic. */
const router: { navigate: NavigateFunction | null } = { navigate: null };

function NavigationProbe() {
  router.navigate = useNavigate();
  return null;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[path]}
    >
      <GroupChatInfo />
      <NavigationProbe />
    </MemoryRouter>,
  );
}

/** Attend le groupe affiché : son nom est le titre de la page. */
const groupHeading = (name = "Sortie du dimanche") =>
  screen.findByRole("heading", { level: 1, name });

const nameInput = () => screen.getByRole("textbox", { name: "Nom du groupe" });
const renameButton = () =>
  screen.getByRole("button", { name: /^(Renommer le groupe|Renommage…)$/ });
const addToggle = () =>
  screen.getByRole("button", { name: "Ajouter des amis" });
const addButton = () =>
  screen.getByRole("button", { name: /^(Ajouter au groupe|Ajout…)$/ });

describe("infos d'un groupe", () => {
  let getDetails: MockInstance<typeof apiClient.getGroupChat>;
  let getFriends: MockInstance<typeof apiClient.getMutualFriends>;
  let rename: MockInstance<typeof apiClient.renameGroupChat>;
  let add: MockInstance<typeof apiClient.addGroupChatMembers>;
  let leave: MockInstance<typeof apiClient.leaveGroupChat>;

  beforeEach(() => {
    getDetails = vi.spyOn(apiClient, "getGroupChat").mockResolvedValue(DETAILS);
    getFriends = vi
      .spyOn(apiClient, "getMutualFriends")
      .mockResolvedValue(FRIENDS);
    rename = vi
      .spyOn(apiClient, "renameGroupChat")
      .mockResolvedValue(undefined);
    add = vi
      .spyOn(apiClient, "addGroupChatMembers")
      .mockResolvedValue(undefined);
    leave = vi.spyOn(apiClient, "leaveGroupChat").mockResolvedValue(undefined);
  });

  afterEach(() => {
    push.mockClear();
    vi.restoreAllMocks();
  });

  describe("affichage", () => {
    it("présente le nom, les membres que je vois et la date de création", async () => {
      renderAt(INFO_PATH);

      expect(await groupHeading()).toBeInTheDocument();
      expect(screen.getByText("Infos du groupe")).toBeInTheDocument();
      expect(
        screen.getByText("3 membres · créé le 6 décembre 2026"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { level: 2, name: "Membres" }),
      ).toBeInTheDocument();
      expect(screen.getByText("3 membres sur 25")).toBeInTheDocument();
      expect(getDetails).toHaveBeenCalledWith(
        GROUP_ID,
        expect.any(AbortSignal),
      );
      expect(getFriends).not.toHaveBeenCalled();
    });

    it("titre un groupe sans nom avec les autres membres et propose de le nommer", async () => {
      getDetails.mockResolvedValue({ ...DETAILS, name: null });
      renderAt(INFO_PATH);

      expect(await groupHeading("Hugo et Lea")).toBeInTheDocument();
      expect(nameInput()).toHaveValue("");
      expect(nameInput()).toHaveAttribute("placeholder", "Hugo et Lea");
      expect(
        screen.getByText(
          "Sans nom, chaque membre voit les pseudos des autres. Tous les membres peuvent le nommer.",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText("Donne un nom au groupe.")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Renommer le groupe" }),
      ).toHaveAttribute("aria-disabled", "true");
    });

    it("relie chaque autre membre à son profil, dont le retour ramène à ces infos", async () => {
      renderAt(HOME_INFO_PATH);
      await groupHeading();

      const rows = within(
        screen.getByRole("list", { name: "Membres" }),
      ).getAllByRole("listitem");
      expect(rows).toHaveLength(3);
      expect(rows[0]).toHaveTextContent("Lucas_Run(toi)");
      expect(within(rows[0]).queryByRole("link")).toBeNull();

      const hugo = screen.getByRole("link", { name: "Voir le profil de Hugo" });
      expect(hugo).toHaveAttribute(
        "href",
        `/amis/${HUGO.id}?retour=groupe&groupe=${GROUP_ID}&boite=accueil`,
      );
      expect(hugo).toHaveAccessibleDescription(`Niveau${NBSP}4`);
      expect(
        screen.getByRole("link", { name: "Voir le profil de Lea" }),
      ).toHaveAccessibleDescription(`Sport pratiqué : Trail · Niveau${NBSP}4`);
    });

    it("ramène à la discussion du groupe, contexte de l'accueil compris", async () => {
      const user = userEvent.setup();
      renderAt(HOME_INFO_PATH);
      await groupHeading();

      const back = screen.getByRole("button", { name: "Retour au groupe" });
      await user.click(back);

      expect(push).toHaveBeenCalledExactlyOnceWith(
        `/messages/groupes/${GROUP_ID}?boite=accueil`,
        "back",
        "replace",
      );
    });

    it("écarte un identifiant mal formé et ramène à l'onglet Groupes", async () => {
      const user = userEvent.setup();
      renderAt("/messages/groupes/pas-un-groupe/infos");

      expect(
        screen.getByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Retour aux groupes" }),
      );

      expect(push).toHaveBeenCalledExactlyOnceWith(
        "/messages?onglet=groupes",
        "back",
        "replace",
      );
      expect(getDetails).not.toHaveBeenCalled();
    });

    it("affiche un écran clair quand le groupe a disparu", async () => {
      const user = userEvent.setup();
      getDetails.mockRejectedValue(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
      renderAt(HOME_INFO_PATH);

      expect(
        await screen.findByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ce groupe n’existe plus, ou tu n’en fais plus partie.",
      );
      expect(
        screen.queryByRole("button", { name: "Quitter le groupe" }),
      ).toBeNull();
      await user.click(
        screen.getByRole("button", { name: "Voir mes groupes" }),
      );

      expect(push).toHaveBeenCalledExactlyOnceWith(
        "/messages?onglet=groupes&boite=accueil",
        "back",
        "replace",
      );
    });

    it("propose de réessayer quand le groupe ne se charge pas", async () => {
      const user = userEvent.setup();
      getDetails.mockRejectedValueOnce(new TypeError("réseau inaccessible"));
      renderAt(INFO_PATH);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de charger le groupe.",
      );
      await user.click(screen.getByRole("button", { name: "Réessayer" }));

      expect(await groupHeading()).toBeInTheDocument();
    });

    it("relit le groupe au retour sur la page", async () => {
      renderAt(INFO_PATH);
      await groupHeading();
      expect(getDetails).toHaveBeenCalledTimes(1);

      act(() => {
        void router.navigate?.(`/amis/${HUGO.id}`);
      });
      getDetails.mockResolvedValue({ ...DETAILS, name: "Sortie du lundi" });
      act(() => {
        void router.navigate?.(INFO_PATH);
      });

      expect(await groupHeading("Sortie du lundi")).toBeInTheDocument();
      expect(getDetails).toHaveBeenCalledTimes(2);
    });
  });

  describe("renommage", () => {
    it("renomme le groupe avec le nom nettoyé et met le titre à jour", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();

      expect(nameInput()).toHaveValue("Sortie du dimanche");
      expect(nameInput()).toHaveAccessibleDescription(
        "18 caractères sur 60 Tous les membres voient ce nom et peuvent le changer.",
      );
      expect(renameButton()).toHaveAttribute("aria-disabled", "true");

      await user.clear(nameInput());
      await user.type(nameInput(), "  Sortie du lundi ");
      expect(renameButton()).toHaveAttribute("aria-disabled", "false");
      await user.click(renameButton());

      expect(rename).toHaveBeenCalledExactlyOnceWith(
        GROUP_ID,
        "Sortie du lundi",
      );
      expect(await groupHeading("Sortie du lundi")).toBeInTheDocument();
      expect(screen.getByText("Nom du groupe modifié.")).toBeInTheDocument();
      expect(nameInput()).toHaveValue("Sortie du lundi");
      expect(renameButton()).toHaveAttribute("aria-disabled", "true");
    });

    it("applique les règles de la création avant tout envoi", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();

      await user.clear(nameInput());
      expect(screen.getByText("Donne un nom au groupe.")).toBeInTheDocument();
      expect(renameButton()).toHaveAccessibleDescription(
        "Donne un nom au groupe.",
      );
      await user.click(renameButton());

      await user.type(nameInput(), "x".repeat(61));
      expect(nameInput()).toHaveAttribute("aria-invalid", "true");
      expect(renameButton()).toHaveAccessibleDescription(
        "Raccourcis le nom : 60 caractères au plus.",
      );
      await user.type(nameInput(), "{Enter}");

      expect(rename).not.toHaveBeenCalled();
    });

    it("explique un refus et garde la saisie", async () => {
      const user = userEvent.setup();
      rename.mockRejectedValueOnce(
        new ApiError("Rate limit exceeded, retry in 1 minute", 429),
      );
      renderAt(INFO_PATH);
      await groupHeading();

      await user.clear(nameInput());
      await user.type(nameInput(), "Sortie du lundi{Enter}");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Trop de demandes en peu de temps. Réessaie plus tard.",
      );
      expect(nameInput()).toHaveValue("Sortie du lundi");
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Sortie du dimanche",
      );
    });

    it("ferme les infos quand le groupe a disparu", async () => {
      const user = userEvent.setup();
      rename.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
      renderAt(INFO_PATH);
      await groupHeading();

      await user.clear(nameInput());
      await user.type(nameInput(), "Sortie du lundi{Enter}");

      expect(
        await screen.findByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
    });

    it("relit un groupe disparu au retour sur la page, après un nouvel ajout", async () => {
      const user = userEvent.setup();
      rename.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
      renderAt(INFO_PATH);
      await groupHeading();
      await user.clear(nameInput());
      await user.type(nameInput(), "Sortie du lundi{Enter}");
      await screen.findByRole("heading", { name: "Discussion introuvable" });

      act(() => {
        void router.navigate?.("/messages?onglet=groupes");
      });
      act(() => {
        void router.navigate?.(INFO_PATH);
      });

      expect(await groupHeading()).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Discussion introuvable" }),
      ).toBeNull();
    });
  });

  describe("ajout d'amis", () => {
    it("propose mes amis réciproques, les membres notés « Déjà membre »", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();

      expect(addToggle()).toHaveAttribute("aria-expanded", "false");
      expect(addToggle()).toHaveAccessibleDescription(`22${NBSP}places libres`);
      await user.click(addToggle());

      expect(addToggle()).toHaveAttribute("aria-expanded", "true");
      expect(
        await screen.findByRole("checkbox", { name: "Éloïse" }),
      ).not.toBeChecked();
      const hugo = screen.getByRole("checkbox", { name: "Hugo Déjà membre" });
      expect(hugo).toBeChecked();
      expect(hugo).toBeDisabled();
      expect(screen.getByText("Aucun ami choisi.")).toBeInTheDocument();
      expect(addButton()).toHaveAttribute("aria-disabled", "true");
      expect(addButton()).toHaveAccessibleDescription(
        "Choisis au moins un ami.",
      );
    });

    it("ajoute les amis choisis, puis relit les membres", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));
      await user.click(screen.getByRole("checkbox", { name: "Éloïse" }));
      expect(screen.getByText("2 amis choisis.")).toBeInTheDocument();

      getDetails.mockResolvedValue({
        ...DETAILS,
        members: [
          ...MEMBERS,
          member(mutualFriend(ELOISE)),
          member(mutualFriend(SAM)),
        ],
      });
      await user.click(addButton());

      expect(add).toHaveBeenCalledExactlyOnceWith(GROUP_ID, [
        ELOISE.id,
        SAM.id,
      ]);
      expect(
        await screen.findByText("2 amis ajoutés au groupe."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(addToggle()).toHaveFocus();
      expect(addToggle()).toHaveAttribute("aria-expanded", "false");
      expect(await screen.findByText("5 membres sur 25")).toBeInTheDocument();
      expect(addToggle()).toHaveAccessibleDescription(`20${NBSP}places libres`);
    });

    it("limite le choix aux places restantes", async () => {
      const user = userEvent.setup();
      // Moi et 22 amis : 23 membres, 2 places libres.
      const friends = numberedFriends(25);
      getDetails.mockResolvedValue({
        ...DETAILS,
        members: [
          member(mutualFriend(ME), true),
          ...friends.slice(0, 22).map((friend) => member(friend)),
        ],
      });
      getFriends.mockResolvedValue(friends);
      renderAt(INFO_PATH);
      await groupHeading();

      expect(addToggle()).toHaveAccessibleDescription(`2${NBSP}places libres`);
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Ami 23" }));
      await user.click(screen.getByRole("checkbox", { name: "Ami 24" }));

      expect(
        screen.getByText("2 amis choisis : le groupe sera complet."),
      ).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Ami 25" })).toBeDisabled();
    });

    it("désactive l'ajout quand le groupe est complet", async () => {
      const user = userEvent.setup();
      getDetails.mockResolvedValue({
        ...DETAILS,
        members: [
          member(mutualFriend(ME), true),
          ...numberedFriends(24).map((friend) => member(friend)),
        ],
      });
      renderAt(INFO_PATH);
      await groupHeading();

      expect(addToggle()).toHaveAttribute("aria-disabled", "true");
      expect(addToggle()).toHaveAccessibleDescription(
        `Le groupe est complet : 25${NBSP}membres au plus.`,
      );
      await user.click(addToggle());

      expect(addToggle()).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(getFriends).not.toHaveBeenCalled();
    });

    it("explique un groupe complet pour l'API et relit les membres", async () => {
      const user = userEvent.setup();
      add.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.groupFull, 409),
      );
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));
      await user.click(addButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        `Ce groupe est complet : 25 membres au plus.`,
      );
      expect(screen.getByRole("checkbox", { name: "Sam" })).toBeChecked();
      await waitFor(() => expect(getDetails).toHaveBeenCalledTimes(2));
    });

    it("relit mes amis quand l'un d'eux n'est plus proposable", async () => {
      const user = userEvent.setup();
      add.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.playerNotFound, 404),
      );
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));

      getFriends.mockResolvedValue([ELOISE, HUGO, LEA].map(mutualFriend));
      await user.click(addButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Un des amis choisis n’est plus disponible. Vérifie ta sélection.",
      );
      await waitFor(() =>
        expect(screen.queryByRole("checkbox", { name: "Sam" })).toBeNull(),
      );
      expect(screen.getByText("Aucun ami choisi.")).toBeInTheDocument();
      expect(getFriends).toHaveBeenCalledTimes(2);
    });

    it("ferme les infos quand le groupe a disparu", async () => {
      const user = userEvent.setup();
      add.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));
      await user.click(addButton());

      expect(
        await screen.findByRole("heading", { name: "Discussion introuvable" }),
      ).toBeInTheDocument();
    });

    it("indique quand tous mes amis réciproques sont déjà membres", async () => {
      const user = userEvent.setup();
      getFriends.mockResolvedValue([HUGO, LEA].map(mutualFriend));
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());

      expect(
        await screen.findByText(
          "Tous tes amis réciproques font déjà partie du groupe.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Trouver des amis" }),
      ).toHaveAttribute("href", "/amis");
      expect(
        screen.queryByRole("button", { name: "Ajouter au groupe" }),
      ).toBeNull();
    });

    it("annule le choix et rend le focus au bouton", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));

      await user.click(screen.getByRole("button", { name: "Annuler" }));

      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(addToggle()).toHaveFocus();
      await user.click(addToggle());
      expect(await screen.findByText("Aucun ami choisi.")).toBeInTheDocument();
      expect(add).not.toHaveBeenCalled();
    });

    it("n'ajoute qu'une fois sur un double appui", async () => {
      const user = userEvent.setup();
      const request = deferred<void>();
      add.mockReturnValue(request.promise);
      renderAt(INFO_PATH);
      await groupHeading();
      await user.click(addToggle());
      await user.click(await screen.findByRole("checkbox", { name: "Sam" }));

      await user.click(addButton());
      await user.click(addButton());
      expect(addButton()).toHaveTextContent("Ajout…");
      await act(async () => {
        request.resolve();
        await request.promise;
      });

      expect(add).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByText("1 ami ajouté au groupe."),
      ).toBeInTheDocument();
    });
  });

  describe("départ", () => {
    it("demande confirmation, puis ramène à la liste des groupes", async () => {
      const user = userEvent.setup();
      renderAt(HOME_INFO_PATH);
      await groupHeading();

      await user.click(
        screen.getByRole("button", { name: "Quitter le groupe" }),
      );
      const dialog = screen.getByRole("alertdialog", {
        name: "Quitter le groupe ?",
      });
      expect(dialog).toHaveTextContent(
        "Tu n’auras plus accès à l’historique de « Sortie du dimanche », même si un membre t’ajoute à nouveau. Si tu es le dernier membre, le groupe disparaît avec tous ses messages.",
      );
      await user.click(within(dialog).getByRole("button", { name: "Quitter" }));

      expect(leave).toHaveBeenCalledExactlyOnceWith(GROUP_ID);
      await waitFor(() =>
        expect(push).toHaveBeenCalledExactlyOnceWith(
          "/messages?onglet=groupes&boite=accueil",
          "back",
          "replace",
        ),
      );
    });

    it("ne quitte rien quand la confirmation est annulée", async () => {
      const user = userEvent.setup();
      renderAt(INFO_PATH);
      await groupHeading();

      await user.click(
        screen.getByRole("button", { name: "Quitter le groupe" }),
      );
      await user.click(screen.getByRole("button", { name: "Annuler" }));

      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(leave).not.toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });

    it("traite un départ déjà fait comme réussi", async () => {
      const user = userEvent.setup();
      leave.mockRejectedValueOnce(
        new ApiError(GROUP_CHAT_API_ERRORS.groupNotFound, 404),
      );
      renderAt(INFO_PATH);
      await groupHeading();

      await user.click(
        screen.getByRole("button", { name: "Quitter le groupe" }),
      );
      await user.click(screen.getByRole("button", { name: "Quitter" }));

      await waitFor(() =>
        expect(push).toHaveBeenCalledExactlyOnceWith(
          "/messages?onglet=groupes",
          "back",
          "replace",
        ),
      );
    });

    it("reste sur les infos et explique un échec", async () => {
      const user = userEvent.setup();
      leave.mockRejectedValueOnce(new TypeError("réseau inaccessible"));
      renderAt(INFO_PATH);
      await groupHeading();

      await user.click(
        screen.getByRole("button", { name: "Quitter le groupe" }),
      );
      await user.click(screen.getByRole("button", { name: "Quitter" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de quitter le groupe. Réessaie.",
      );
      expect(push).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: "Quitter le groupe" }),
      ).toHaveAttribute("aria-disabled", "false");
    });
  });
});
