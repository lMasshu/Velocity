import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IonReactRouter } from "@ionic/react-router";
import FriendSearch, {
  DROPDOWN_LIMIT,
  MEMBERS_LIMIT,
  VISIBLE_FRIENDS,
} from "./FriendSearch";
import {
  apiClient,
  FriendActivityDto,
  LeaderboardEntryDto,
  PublicPlayerDto,
  SearchedPlayerDto,
  SuggestedPlayerDto,
} from "../../services/apiClient";
import { captainTeam, teamLeaderboard } from "../teams/teamTestData";

const player = (id: string, username: string, level = 1): PublicPlayerDto => ({
  id,
  username,
  level,
  experience: (level - 1) * 1000,
  createdAt: "2026-11-01T00:00:00.000Z",
});

const TEST = player("p-test", "test", 8);
const LUCAS = player("p-lucas", "Lucas_Run", 1);
const HUGO = player("p-hugo", "Hugo_Bike", 7);
const LEA = player("p-lea", "Lea_Trail", 4);
const NINA = player("p-nina", "Nina", 2);
const ME = player("p-me", "mathieu_sueur", 1);

const entry = (
  who: PublicPlayerDto,
  km: number,
  rank: number,
  isMe = false,
): LeaderboardEntryDto => ({
  ...who,
  distanceMeters: km * 1000,
  activityCount: km > 0 ? 1 : 0,
  progressPoints: 0,
  contribution: 0,
  rank,
  isMe,
});

const sortie = (
  id: string,
  who: PublicPlayerDto,
  activityType: FriendActivityDto["activityType"],
  startedAt: Date,
  km: number,
  minutes: number,
): FriendActivityDto => ({
  id,
  player: who,
  activityType,
  startedAt: startedAt.toISOString(),
  durationSeconds: minutes * 60,
  distanceMeters: km * 1000,
  elevationGainMeters: 0,
  trace: null,
});

function openActivitiesTab() {
  fireEvent.click(screen.getByRole("tab", { name: /Activités des amis/ }));
}

function openTeamsTab() {
  fireEvent.click(screen.getByRole("tab", { name: /Équipes/ }));
}

function renderPage(path = "/amis") {
  window.history.replaceState(null, "", path);
  return render(
    <IonReactRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <FriendSearch />
    </IonReactRouter>,
  );
}

/** Bouton de suivi de la carte d'un joueur dans une liste donnée. */
async function followButton(
  list: HTMLElement,
  username: string,
  label: "Suivre" | "Ne plus suivre",
): Promise<HTMLElement> {
  const card = await within(list).findByRole("listitem", { name: username });
  return within(card).getByText(label);
}

function typeSearch(value: string) {
  fireEvent.input(screen.getByTestId("friends-searchbar"), {
    target: { value },
  });
}

describe("FriendSearch : amis, communauté et recherche", () => {
  let registered: PublicPlayerDto[];
  let friends: PublicPlayerDto[];
  let search: ReturnType<typeof vi.spyOn>;
  let suggestions: ReturnType<typeof vi.spyOn>;
  let follow: ReturnType<typeof vi.spyOn>;
  let unfollow: ReturnType<typeof vi.spyOn>;
  let leaderboard: ReturnType<typeof vi.spyOn>;
  let feed: ReturnType<typeof vi.spyOn>;
  let myTeam: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    registered = [HUGO, LUCAS, TEST];
    friends = [];
    vi.spyOn(apiClient, "getFriends").mockImplementation(async () => [
      ...friends,
    ]);
    search = vi
      .spyOn(apiClient, "searchPlayers")
      .mockImplementation(async (query = "", limit = 20) =>
        registered
          .filter((p) =>
            p.username.toLowerCase().includes(query.trim().toLowerCase()),
          )
          .slice(0, limit)
          .map((p): SearchedPlayerDto => ({
            ...p,
            following: friends.some((f) => f.id === p.id),
          })),
      );
    suggestions = vi
      .spyOn(apiClient, "getFriendSuggestions")
      .mockResolvedValue({ suggestions: [], hasGpsActivity: false });
    feed = vi.spyOn(apiClient, "getFriendsActivities").mockResolvedValue([]);
    leaderboard = vi
      .spyOn(apiClient, "getFriendsLeaderboard")
      .mockResolvedValue([entry(ME, 0, 1, true)]);
    follow = vi
      .spyOn(apiClient, "followPlayer")
      .mockImplementation(async (id) => {
        friends.push(registered.find((p) => p.id === id)!);
      });
    unfollow = vi
      .spyOn(apiClient, "unfollowPlayer")
      .mockImplementation(async (id) => {
        friends = friends.filter((f) => f.id !== id);
      });
    // Onglet Équipes : joueur sans équipe ni invitation, sauf mention contraire.
    myTeam = vi.spyOn(apiClient, "getMyTeam").mockResolvedValue(null);
    vi.spyOn(apiClient, "getReceivedTeamInvitations").mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("en-tête", () => {
    it("reprend la barre commune des onglets, avec la recherche en dessous", async () => {
      renderPage();

      const title = await screen.findByText("Amis", { selector: "ion-title" });
      const toolbar = title.closest("ion-toolbar");
      const links = Array.from(
        toolbar?.querySelectorAll("ion-button") ?? [],
        (button) => button.getAttribute("router-link"),
      );
      expect(links).toEqual([
        "/messages",
        "/parametres",
        "/notifications",
        "/profil",
      ]);
      expect(screen.getByTestId("friends-searchbar")).toBeInTheDocument();
    });
  });

  describe("recherche", () => {
    it("affiche les propositions juste sous la barre, sans toucher aux membres", async () => {
      renderPage();
      const members = await screen.findByRole("list", { name: "Membres" });
      await waitFor(() =>
        expect(within(members).getAllByRole("listitem")).toHaveLength(3),
      );

      typeSearch("tes");

      const dropdown = await screen.findByRole("list", {
        name: "Résultats de recherche",
      });
      expect(
        within(dropdown)
          .getAllByRole("listitem")
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual(["test"]);
      expect(search).toHaveBeenLastCalledWith("tes", DROPDOWN_LIMIT);
      // La liste des membres n'est pas filtrée par la recherche.
      expect(
        within(screen.getByRole("list", { name: "Membres" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(3);
    });

    it("pas de liste de propositions tant que rien n'est tapé", async () => {
      renderPage();
      await screen.findByRole("list", { name: "Membres" });
      expect(
        screen.queryByRole("list", { name: "Résultats de recherche" }),
      ).toBeNull();
      expect(search).not.toHaveBeenCalledWith(
        expect.any(String),
        DROPDOWN_LIMIT,
      );
    });

    it("signale qu'aucun pseudo ne correspond", async () => {
      renderPage();
      typeSearch("InconnuXYZ");

      expect(
        await screen.findByText("Aucun membre ne correspond à « InconnuXYZ »."),
      ).toBeInTheDocument();
    });

    it("Échap efface la recherche et ferme les propositions", async () => {
      renderPage();
      typeSearch("tes");
      await screen.findByRole("list", { name: "Résultats de recherche" });

      fireEvent.keyDown(screen.getByTestId("friends-searchbar"), {
        key: "Escape",
      });

      await waitFor(() =>
        expect(
          screen.queryByRole("list", { name: "Résultats de recherche" }),
        ).toBeNull(),
      );
    });

    it("on peut suivre directement depuis les propositions", async () => {
      renderPage();
      typeSearch("tes");
      const dropdown = await screen.findByRole("list", {
        name: "Résultats de recherche",
      });

      fireEvent.click(await followButton(dropdown, "test", "Suivre"));

      await waitFor(() => expect(follow).toHaveBeenCalledWith("p-test"));
      expect(await screen.findByText("Mes amis • 1")).toBeInTheDocument();
    });
  });

  describe("membres inscrits", () => {
    it(`n'en demande que ${MEMBERS_LIMIT} et invite à chercher les autres`, async () => {
      registered = Array.from({ length: 30 }, (_, i) =>
        player(`m-${i}`, `membre_${String(i).padStart(2, "0")}`),
      );
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      await waitFor(() =>
        expect(within(members).getAllByRole("listitem")).toHaveLength(
          MEMBERS_LIMIT,
        ),
      );
      expect(search).toHaveBeenCalledWith("", MEMBERS_LIMIT);
      expect(
        screen.getByText(/utilise la recherche pour trouver les autres/),
      ).toBeInTheDocument();
    });

    it("suivre un membre l'ajoute à mes amis, puis on peut ne plus le suivre", async () => {
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      fireEvent.click(await followButton(members, "test", "Suivre"));
      await waitFor(() => expect(follow).toHaveBeenCalledWith("p-test"));
      expect(await screen.findByText("Mes amis • 1")).toBeInTheDocument();

      fireEvent.click(await followButton(members, "test", "Ne plus suivre"));
      await waitFor(() => expect(unfollow).toHaveBeenCalledWith("p-test"));
      expect(await screen.findByText("Mes amis • 0")).toBeInTheDocument();
    });

    it("signale un échec de suivi sans changer la liste d'amis", async () => {
      follow.mockRejectedValue(new Error("réseau"));
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      fireEvent.click(await followButton(members, "test", "Suivre"));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de suivre test.",
      );
      expect(screen.getByText("Mes amis • 0")).toBeInTheDocument();
    });

    it("bascule le bouton avant la réponse du serveur", async () => {
      let resolveFollow: () => void = () => {};
      follow.mockImplementation(
        (id: string) =>
          new Promise<void>((resolve) => {
            resolveFollow = () => {
              friends.push(registered.find((p) => p.id === id)!);
              resolve();
            };
          }),
      );
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      fireEvent.click(await followButton(members, "test", "Suivre"));

      // La carte répond tout de suite, sans attendre la requête ni les listes.
      expect(
        await followButton(members, "test", "Ne plus suivre"),
      ).toBeInTheDocument();

      resolveFollow();
      await waitFor(() => expect(follow).toHaveBeenCalledWith("p-test"));
      expect(await screen.findByText("Mes amis • 1")).toBeInTheDocument();
    });
  });

  describe("spécialité", () => {
    it("remplace les points de progression par le sport pratiqué, et les garde à défaut", async () => {
      registered = [
        { ...HUGO, practicedSport: "mtb", accountVisibility: "private" },
        TEST,
      ];
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      const hugo = await within(members).findByRole("listitem", {
        name: "Hugo_Bike",
      });
      expect(hugo).toHaveTextContent("Sport pratiqué : VTT, niveau 7");
      // Ni points de progression (forme courte ou longue), ni ancien « XP ».
      expect(hugo).not.toHaveTextContent(/\bpts?\b|points de progression|XP/);
      // Le lien garde son nom ; la spécialité et le compte privé sont lus en
      // description (l'espace avant la virgule vient de la frontière du span masqué).
      expect(
        within(hugo).getByRole("link", { name: "Voir le profil de Hugo_Bike" }),
      ).toHaveAccessibleDescription(
        /^Sport pratiqué : VTT\s?, niveau 7\s?, compte privé$/,
      );

      const test = within(members).getByRole("listitem", { name: "test" });
      // À l'écran, la forme courte tient sur une ligne ; les lecteurs d'écran
      // entendent la forme longue, pas « pts » épelé.
      expect(within(test).getByText("Niveau 8 · 7 000 pts")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      expect(test).not.toHaveTextContent("XP");
      expect(
        within(test).getByRole("link", { name: "Voir le profil de test" }),
      ).toHaveAccessibleDescription(
        /^Niveau\s8 · 7\s000\spoints de progression$/,
      );
    });

    it("affiche le sport du joueur suggéré sous son pseudo", async () => {
      suggestions.mockResolvedValue({
        suggestions: [
          { ...LEA, practicedSport: "trail", reason: "follows-you" },
          { ...NINA, reason: "follows-you" },
        ],
        hasGpsActivity: true,
      });
      renderPage();

      const list = await screen.findByRole("list", { name: "Suggestions" });
      expect(
        within(list).getByRole("listitem", { name: "Lea_Trail" }),
      ).toHaveTextContent("Sport pratiqué : Trail");
      expect(
        within(list).getByRole("listitem", { name: "Nina" }),
      ).not.toHaveTextContent("Sport pratiqué");
    });
  });

  describe("photos de profil", () => {
    it("affiche la photo des membres qui en ont une, l'initiale sinon", async () => {
      registered = [
        { ...TEST, avatarUrl: "/api/players/p-test/avatar?v=1" },
        HUGO,
      ];
      renderPage();

      const members = await screen.findByRole("list", { name: "Membres" });
      const testCard = await within(members).findByRole("listitem", {
        name: "test",
      });
      expect(testCard.querySelector("img")).toHaveAttribute(
        "src",
        apiClient.resolveUrl("/api/players/p-test/avatar?v=1"),
      );
      const hugoCard = within(members).getByRole("listitem", {
        name: "Hugo_Bike",
      });
      expect(hugoCard.querySelector("img")).toBeNull();
      expect(within(hugoCard).getByText("H")).toBeInTheDocument();
    });
  });

  describe("mes amis", () => {
    it("pas de « Voir tout » tant que les places ne sont pas toutes prises", async () => {
      friends = [HUGO, LUCAS];
      renderPage();

      expect(await screen.findByText("Mes amis • 2")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Voir tout" })).toBeNull();
    });

    it("« Voir tout » affiche la liste complète des amis", async () => {
      friends = [HUGO, LEA, LUCAS, NINA, TEST];
      expect(friends.length).toBeGreaterThan(VISIBLE_FRIENDS);
      renderPage();

      const seeAll = await screen.findByRole("button", { name: "Voir tout" });
      expect(seeAll).toHaveAttribute("aria-expanded", "false");
      expect(
        screen.getByRole("button", { name: "Voir les 1 autres amis" }),
      ).toBeInTheDocument();

      fireEvent.click(seeAll);

      const all = screen.getByRole("list", { name: "Tous mes amis" });
      expect(
        within(all)
          .getAllByRole("listitem")
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual(["Hugo_Bike", "Lea_Trail", "Lucas_Run", "Nina", "test"]);
      expect(screen.getByRole("button", { name: "Réduire" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    });
  });

  describe("onglets", () => {
    it("Communauté par défaut, Activités des amis au clic", async () => {
      renderPage();

      expect(screen.getByRole("tab", { name: /Communauté/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(
        await screen.findByRole("list", { name: "Membres" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("heading", { name: "Classement entre amis" }),
      ).toBeNull();
      expect(screen.queryByText(/Guilde/i)).toBeNull();
      expect(screen.queryByText("Activités de mes amis")).toBeNull();

      fireEvent.click(screen.getByRole("tab", { name: /Activités des amis/ }));

      // Classement entre amis en haut de l'onglet, avant le fil d'activités.
      const guild = screen.getByRole("heading", {
        name: "Classement entre amis",
      });
      const feed = screen.getByText("Activités de mes amis");
      expect(
        guild.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole("list", { name: "Membres" })).toBeNull();
      // Mes amis restent visibles au-dessus des onglets.
      expect(screen.getByText("Mes amis • 0")).toBeInTheDocument();
    });

    it("reflète l'onglet choisi dans l'adresse", async () => {
      renderPage();
      await screen.findByRole("list", { name: "Membres" });

      openActivitiesTab();
      await waitFor(() =>
        expect(window.location.search).toBe("?onglet=activites"),
      );
      expect(window.location.pathname).toBe("/amis");

      fireEvent.click(screen.getByRole("tab", { name: /Communauté/ }));
      await waitFor(() => expect(window.location.search).toBe(""));
      expect(screen.getByRole("tab", { name: /Communauté/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    it("rouvre Activités des amis depuis l'adresse, au retour du détail d'une sortie", async () => {
      feed.mockResolvedValue([sortie("a-1", LEA, "run", new Date(), 10, 60)]);
      friends = [LEA];
      renderPage("/amis?onglet=activites");

      expect(
        screen.getByRole("tab", { name: /Activités des amis/ }),
      ).toHaveAttribute("aria-selected", "true");
      expect(
        await screen.findByRole("list", { name: "Sorties de mes amis" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Membres" })).toBeNull();
    });

    it("ignore le même paramètre sur une autre page (l'onglet Amis reste monté)", () => {
      renderPage("/profil?onglet=activites");

      expect(screen.getByRole("tab", { name: /Communauté/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });

    it("ne lit les équipes qu'à l'ouverture de l'onglet Équipes, reflété dans l'adresse", async () => {
      renderPage();
      await screen.findByRole("list", { name: "Membres" });
      openActivitiesTab();
      await screen.findByRole("heading", { name: "Classement entre amis" });
      expect(myTeam).not.toHaveBeenCalled();

      openTeamsTab();

      expect(screen.getByRole("tab", { name: /Équipes/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await waitFor(() =>
        expect(window.location.search).toBe("?onglet=equipes"),
      );
      expect(
        await screen.findByRole("heading", { name: "Créer une équipe" }),
      ).toBeInTheDocument();
      expect(myTeam).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole("heading", { name: "Classement entre amis" }),
      ).toBeNull();
      expect(screen.queryByRole("list", { name: "Membres" })).toBeNull();
    });

    it("rouvre Équipes depuis l'adresse et y affiche mon équipe", async () => {
      myTeam.mockResolvedValue(captainTeam());
      vi.spyOn(apiClient, "getTeamLeaderboard").mockResolvedValue(
        teamLeaderboard(),
      );
      vi.spyOn(apiClient, "getSentTeamInvitations").mockResolvedValue([]);
      // Mon équipe affiche aussi ses duels : sans réponse simulée, le test appellerait l'API.
      vi.spyOn(apiClient, "getDuels").mockResolvedValue([]);
      renderPage("/amis?onglet=equipes");

      expect(screen.getByRole("tab", { name: /Équipes/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(
        await screen.findByRole("heading", { name: "Mon équipe Les Foulées" }),
      ).toBeInTheDocument();
      expect(
        await screen.findByRole("list", { name: "Classement de la semaine" }),
      ).toBeInTheDocument();
    });

    it("ignore « onglet=equipes » sur une autre page, sans lire les équipes", () => {
      renderPage("/profil?onglet=equipes");

      expect(screen.getByRole("tab", { name: /Communauté/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(myTeam).not.toHaveBeenCalled();
    });
  });

  describe("activités des amis", () => {
    it("affiche les vraies sorties de mes amis, la plus récente en haut", async () => {
      const now = new Date();
      const hier = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - 1,
        9,
        0,
      );
      const avantHier = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - 2,
        18,
        30,
      );
      // L'API renvoie déjà la plus récente en premier : l'ordre est conservé.
      feed.mockResolvedValue([
        sortie("a-2", HUGO, "bike", hier, 60, 180),
        sortie("a-1", LEA, "run", avantHier, 10, 60),
      ]);
      friends = [HUGO, LEA];
      renderPage();
      openActivitiesTab();

      const list = await screen.findByRole("list", {
        name: "Sorties de mes amis",
      });
      expect(within(list).getAllByRole("listitem")).toHaveLength(2);
      // Chaque carte est un lien vers le détail de la sortie, nommé en entier.
      const links = within(list).getAllByRole("link");
      expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
        "Sortie de vélo de Hugo_Bike, 60,0 km, hier",
        "Sortie de course à pied de Lea_Trail, 10,0 km, il y a 2 jours",
      ]);
      expect(links[0]).toHaveAttribute("href", "/amis/p-hugo/activites/a-2");
      expect(links[0]).toHaveTextContent("Hier · 09:00");
      expect(links[0]).toHaveTextContent(/60,0 km.*3 h 00.*20,0 km\/h/);
      expect(links[1]).toHaveTextContent(/10,0 km.*1 h 00.*6'00"\/km/);
      expect(within(links[1]).getByText(/18:30/).tagName).toBe("TIME");
    });

    it("sans ami : invite à suivre des coureurs", async () => {
      renderPage();
      openActivitiesTab();
      expect(
        await screen.findByText(
          "Suis des coureurs pour voir leurs sorties ici.",
        ),
      ).toBeInTheDocument();
    });

    it("amis sans sortie : le dit clairement", async () => {
      friends = [HUGO];
      renderPage();
      openActivitiesTab();
      expect(
        await screen.findByText(
          "Tes amis n'ont encore enregistré aucune sortie.",
        ),
      ).toBeInTheDocument();
    });

    it("se recharge quand je suis quelqu'un", async () => {
      renderPage();
      const members = await screen.findByRole("list", { name: "Membres" });
      await waitFor(() => expect(feed).toHaveBeenCalledTimes(1));

      fireEvent.click(await followButton(members, "test", "Suivre"));

      await waitFor(() => expect(feed).toHaveBeenCalledTimes(2));
    });
  });

  describe("classement entre amis", () => {
    it("demande la semaine en cours (lundi → lundi suivant)", async () => {
      renderPage();
      await waitFor(() => expect(leaderboard).toHaveBeenCalled());
      const [from, to] = leaderboard.mock.calls[0] as [Date, Date];
      expect(from.getDay()).toBe(1);
      expect(from.getHours()).toBe(0);
      expect(to.getTime() - from.getTime()).toBeGreaterThanOrEqual(
        7 * 24 * 3600 * 1000 - 3600 * 1000,
      );
    });

    it("podium des 3 premiers avec leurs vrais kilomètres", async () => {
      leaderboard.mockResolvedValue([
        entry(HUGO, 42, 1),
        entry(ME, 10, 2, true),
        entry(LEA, 5.25, 3),
        entry(LUCAS, 0, 4),
      ]);
      friends = [HUGO, LEA, LUCAS];
      renderPage();
      openActivitiesTab();

      const podium = await screen.findByRole("list", {
        name: "Podium de la semaine",
      });
      expect(
        within(podium)
          .getAllByRole("listitem")
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual([
        "Rang 1 : Hugo_Bike, 42,0 km",
        "Rang 2 : toi, 10,0 km",
        "Rang 3 : Lea_Trail, 5,3 km",
      ]);
      expect(screen.queryByText(/Ta place/)).toBeNull();
    });

    it("à égalité, les joueurs partagent la même médaille", async () => {
      leaderboard.mockResolvedValue([
        entry(HUGO, 42, 1),
        entry(LEA, 42, 1),
        entry(ME, 10, 3, true),
      ]);
      friends = [HUGO, LEA];
      renderPage();
      openActivitiesTab();

      const podium = await screen.findByRole("list", {
        name: "Podium de la semaine",
      });
      const steps = within(podium).getAllByRole("listitem");
      expect(steps.map((step) => step.getAttribute("aria-label"))).toEqual([
        "Rang 1 : Hugo_Bike, 42,0 km",
        "Rang 1 : Lea_Trail, 42,0 km",
        "Rang 3 : toi, 10,0 km",
      ]);
      expect(within(steps[0]).getByText("🥇")).toBeInTheDocument();
      expect(within(steps[1]).getByText("🥇")).toBeInTheDocument();
      expect(within(steps[2]).getByText("🥉")).toBeInTheDocument();
    });

    it("hors du podium, ma place est affichée en dessous", async () => {
      leaderboard.mockResolvedValue([
        entry(HUGO, 42, 1),
        entry(LEA, 20, 2),
        entry(LUCAS, 12, 3),
        entry(ME, 3, 4, true),
      ]);
      friends = [HUGO, LEA, LUCAS];
      renderPage();
      openActivitiesTab();

      const myRank = await screen.findByText(/Ta place/);
      expect(myRank).toHaveTextContent("Ta place : #4 sur 4 · 3,0 km");
    });

    it("sans ami : seul au classement, avec une invitation à suivre", async () => {
      renderPage();
      openActivitiesTab();

      const podium = await screen.findByRole("list", {
        name: "Podium de la semaine",
      });
      expect(within(podium).getAllByRole("listitem")).toHaveLength(1);
      expect(
        screen.getByText(/Suis des coureurs pour te mesurer à eux/),
      ).toBeInTheDocument();
    });

    it("classe par défaut sur la distance d'un seul sport", async () => {
      renderPage();
      await waitFor(() => expect(leaderboard).toHaveBeenCalled());
      expect(leaderboard.mock.calls[0][2]).toEqual({
        metric: "distance",
        sport: "run",
      });
    });

    it("le sélecteur change de sport, puis passe à la contribution", async () => {
      friends = [HUGO];
      renderPage();
      openActivitiesTab();
      const select = await screen.findByLabelText("Classer par");
      await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(1));

      fireEvent.change(select, { target: { value: "bike" } });
      await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(2));
      expect(leaderboard.mock.calls[1][2]).toEqual({
        metric: "distance",
        sport: "bike",
      });
      expect(
        await screen.findByText(
          "Toi et tes amis · Vélo, distance de la semaine",
        ),
      ).toBeInTheDocument();

      leaderboard.mockResolvedValue([
        { ...entry(HUGO, 0, 1), contribution: 1234 },
        { ...entry(ME, 0, 2, true), contribution: 10 },
      ]);
      fireEvent.change(select, { target: { value: "contribution" } });
      await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(3));
      expect(leaderboard.mock.calls[2][2]).toEqual({ metric: "contribution" });

      const podium = await screen.findByRole("list", {
        name: "Podium de la semaine",
      });
      await waitFor(() =>
        expect(
          within(podium)
            .getAllByRole("listitem")
            .map((item) => item.getAttribute("aria-label")),
        ).toEqual([
          "Rang 1 : Hugo_Bike, 1\u202f234\u00a0points",
          "Rang 2 : toi, 10\u00a0points",
        ]),
      );
    });

    it("se met à jour quand je suis quelqu'un", async () => {
      renderPage();
      const members = await screen.findByRole("list", { name: "Membres" });
      await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(1));

      fireEvent.click(await followButton(members, "test", "Suivre"));

      await waitFor(() => expect(leaderboard).toHaveBeenCalledTimes(2));
    });
  });

  describe("suggestions", () => {
    it("propose les coureurs de ma ville et de ma dernière sortie", async () => {
      const suggested: SuggestedPlayerDto[] = [
        { ...LUCAS, reason: "main-zone", activityCount: 3 },
        { ...HUGO, reason: "last-zone", activityCount: 1 },
      ];
      suggestions.mockResolvedValue({
        suggestions: suggested,
        hasGpsActivity: true,
      });
      renderPage();

      const list = await screen.findByRole("list", { name: "Suggestions" });
      expect(
        within(list).getByRole("link", { name: "Voir le profil de Lucas_Run" }),
      ).toHaveAttribute("href", "/amis/p-lucas");
      expect(
        within(list).getByText("Court dans ta ville · 3 sorties"),
      ).toBeInTheDocument();
      expect(
        within(list).getByText("Près de ta dernière sortie · 1 sortie"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/voir aussi les coureurs/)).toBeNull();
    });

    it("explique pourquoi : il me suit, ou mes amis le suivent", async () => {
      suggestions.mockResolvedValue({
        suggestions: [
          { ...LUCAS, reason: "follows-you" },
          {
            ...HUGO,
            reason: "mutual-friends",
            mutualCount: 3,
            viaUsername: "Lea_Trail",
          },
          {
            ...TEST,
            reason: "mutual-friends",
            mutualCount: 1,
            viaUsername: "Nina",
          },
        ],
        hasGpsActivity: false,
      });
      renderPage();

      const list = await screen.findByRole("list", { name: "Suggestions" });
      const card = (name: string) =>
        within(list).getByRole("listitem", { name });
      expect(card("Lucas_Run")).toHaveTextContent("Te suit");
      expect(card("Hugo_Bike")).toHaveTextContent(
        "Suivi par Lea_Trail et 2 autres",
      );
      expect(card("test")).toHaveTextContent("Suivi par Nina");
      expect(card("test")).toHaveTextContent("Niv. 8");
      // Sans sortie GPS, les suggestions de proximité manquent : on le dit.
      expect(
        screen.getByText(/voir aussi les coureurs près de chez toi/),
      ).toBeInTheDocument();
    });

    it("suivre depuis une carte garde les suggestions affichées pendant le rechargement", async () => {
      suggestions.mockResolvedValueOnce({
        suggestions: [{ ...LUCAS, reason: "follows-you" }],
        hasGpsActivity: true,
      });
      let refreshed: (value: {
        suggestions: [];
        hasGpsActivity: true;
      }) => void = () => undefined;
      suggestions.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            refreshed = resolve;
          }),
      );
      renderPage();

      const list = await screen.findByRole("list", { name: "Suggestions" });
      fireEvent.click(await followButton(list, "Lucas_Run", "Suivre"));

      await waitFor(() => expect(follow).toHaveBeenCalledWith("p-lucas"));
      await waitFor(() => expect(suggestions).toHaveBeenCalledTimes(2));
      expect(screen.getByRole("list", { name: "Suggestions" })).toBeVisible();
      expect(screen.queryByText("Chargement des suggestions…")).toBeNull();

      refreshed({ suggestions: [], hasGpsActivity: true });
      expect(
        await screen.findByText("Pas de nouvelle suggestion"),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole("region", { name: "Mes amis" })).getByRole(
          "link",
          { name: "Voir le profil de Lucas_Run" },
        ),
      ).toBeInTheDocument();
    });

    it("sans sortie GPS : invite à enregistrer une sortie", async () => {
      renderPage();
      expect(
        await screen.findByText(/Enregistre une sortie GPS/),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Trouve des membres près de toi"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Enregistrer une sortie" }),
      ).toHaveAttribute("href", "/enregistrer/sport");
    });

    it("personne à proposer malgré mes sorties : place le curseur dans la recherche", async () => {
      suggestions.mockResolvedValue({ suggestions: [], hasGpsActivity: true });
      renderPage();
      const searchbar = screen.getByTestId("friends-searchbar");
      const setFocus = vi.fn().mockResolvedValue(undefined);
      Object.assign(searchbar, { setFocus });

      fireEvent.click(
        await screen.findByRole("button", { name: "Chercher un pseudo" }),
      );

      expect(setFocus).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/Enregistre une sortie GPS/)).toBeNull();
    });

    it("signale une erreur réseau sur les suggestions et permet de réessayer", async () => {
      suggestions.mockRejectedValueOnce(new Error("réseau indisponible"));
      suggestions.mockResolvedValue({
        suggestions: [{ ...LUCAS, reason: "main-zone", activityCount: 2 }],
        hasGpsActivity: true,
      });
      renderPage();

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de charger les suggestions.",
      );
      expect(screen.queryByText(/Enregistre une sortie GPS/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

      expect(
        await screen.findByRole("list", { name: "Suggestions" }),
      ).toHaveTextContent("Lucas_Run");
    });

    it("ne repropose pas un joueur suivi quand le rechargement des suggestions échoue", async () => {
      suggestions.mockResolvedValueOnce({
        suggestions: [
          { ...LUCAS, reason: "follows-you" },
          { ...HUGO, reason: "main-zone", activityCount: 2 },
        ],
        hasGpsActivity: true,
      });
      suggestions.mockRejectedValueOnce(new Error("réseau indisponible"));
      // Le nouvel essai reste en cours : l'ancienne liste s'affiche en attendant.
      suggestions.mockImplementationOnce(() => new Promise(() => undefined));
      renderPage();

      const list = await screen.findByRole("list", { name: "Suggestions" });
      fireEvent.click(await followButton(list, "Lucas_Run", "Suivre"));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Impossible de charger les suggestions.",
      );
      fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

      // Lucas est déjà suivi : sa carte ne doit pas revenir, son bouton le désabonnerait.
      await waitFor(() => {
        const retried = screen.getByRole("list", { name: "Suggestions" });
        expect(
          within(retried).getByRole("listitem", { name: "Hugo_Bike" }),
        ).toBeInTheDocument();
        expect(
          within(retried).queryByRole("listitem", { name: "Lucas_Run" }),
        ).toBeNull();
      });
    });
  });
});
