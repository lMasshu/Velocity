import { alerteOuverte } from "../support/equipes";
import {
  boutonDeLaPage,
  bulleEnvoyee,
  bulleRecue,
  caseDeLAmi,
  champDeLaPage,
  envoyerMessage,
  evenementDuGroupe,
  ligneDuGroupe,
  ongletMessagerie,
  ouvrirOngletGroupes,
  pageAffichee,
} from "../support/groupes";

const peer = {
  id: "a56ba504-7e28-486e-acfd-0dd0dfe4bfa2",
  username: "Camille_Trail",
  level: 3,
  experience: 2100,
  createdAt: "2026-11-30T10:00:00.000Z",
};
const peerPath = `/amis/${peer.id}`;
const peerApi = `**/api/friends/${peer.id}`;

function profilePayload(following: boolean, followsMe: boolean) {
  return {
    player: peer,
    following,
    followsMe,
    followerCount: following ? 4 : 3,
    followingCount: 2,
    activitySummary: following
      ? { activityCount: 2, distanceMeters: 7400, durationSeconds: 3600 }
      : null,
  };
}

const showcase = {
  trophies: [
    {
      id: "trail-climb-500",
      name: "Chèvre des montagnes",
      description: "Gravir 500 m de D+ en une sortie trail.",
      rarity: "rare",
      sport: "trail",
    },
  ],
  collectionSize: 42,
  exploits: {
    longestDistance: { sport: "trail", value: 21400 },
    biggestClimb: { sport: "trail", value: 860 },
    bestWeeklyStreak: 5,
    questsCompleted: 12,
  },
};

function visit(path: string) {
  cy.visit(path, {
    onBeforeLoad: (win) =>
      win.localStorage.setItem("stride_session_token", "fixture"),
  });
}

function profileButton(label: string | RegExp) {
  return cy.contains(
    ".ion-page:not(.ion-page-hidden) .friend-profile-hero .sq-profile-action",
    label,
  );
}

function boutonRetour(libelle: string) {
  return cy
    .get("ion-router-outlet .ion-page:not(.ion-page-hidden)")
    .find(`button[aria-label="${libelle}"]:visible`)
    .should("have.length", 1);
}

function ouvrirProfilDepuisDiscussion() {
  cy.get("ion-router-outlet .ion-page:not(.ion-page-hidden) ion-title")
    .find(`a[aria-label="Voir le profil de ${peer.username}"]:visible`)
    .should("have.length", 1)
    .click();
  cy.location("pathname").should("eq", peerPath);
  cy.contains("h1", peer.username).should("be.visible");
}

/**
 * Titre de l'écran affiché centré dans la barre ou, si la place manque, collé au
 * retour ou au menu sans les chevaucher. La largeur des textes dépend des polices
 * du système : la position attendue se calcule, la CI Linux décalant le titre à
 * des largeurs où Windows le centre.
 */
function verifierTitreCentre() {
  for (const largeur of [320, 360, 390, 1280]) {
    cy.viewport(largeur, 800);
    cy.get(
      "ion-router-outlet .ion-page:not(.ion-page-hidden) ion-header ion-title",
    ).should(($titre) => {
      expect($titre).to.have.length(1);
      const titre = $titre[0];
      const barre = titre.closest("ion-toolbar")!;
      const texte = titre.ownerDocument.createRange();
      texte.selectNodeContents(titre);
      const rect = texte.getBoundingClientRect();
      const cadre = barre.getBoundingClientRect();
      const retour = barre
        .querySelector('[slot="start"]')!
        .getBoundingClientRect();
      const menu = barre.querySelector('[slot="end"]')?.getBoundingClientRect();
      const demi = rect.width / 2;
      let attendu = Math.max(cadre.left + cadre.width / 2, retour.right + demi);
      if (menu) attendu = Math.min(attendu, menu.left - demi);
      expect(demi, `largeur du titre à ${largeur} px`).to.be.greaterThan(0);
      expect(rect.left).to.be.at.least(retour.right - 0.5);
      if (menu) expect(rect.right).to.be.at.most(menu.left + 0.5);
      expect(rect.left + demi, `centre du titre à ${largeur} px`).to.be.closeTo(
        attendu,
        1,
      );
    });
  }
}

// Sortie d'un ami : vraies réponses de l'API (fixtures friend-activit*.json), sans aucune
// position dans la série ni tracé dans le fil.
const coureur = {
  id: "89d437fe-0f8f-4fa7-a479-902ef7ae358c",
  username: "runner_1",
  level: 1,
  experience: 0,
  createdAt: "2026-12-04T12:41:08.405Z",
  avatarUrl: null,
  practicedSport: null,
  accountVisibility: "public",
};
const sortieAmiId = "8aff8c77-f9cc-4551-b10a-87f2b3cf1bb1";
const sortieAmiPath = `/amis/${coureur.id}/activites/${sortieAmiId}`;
const sortieAmiApi = `**/api/friends/${coureur.id}/activities/${sortieAmiId}`;
// 40 caractères, la longueur maximale d'un pseudo.
const pseudoLong = "Jean-Eudes_Alexandre.De_La_Tour_Auvergne";

/** Copie d'une fixture où chaque champ « username » prend le pseudo donné. */
function avecPseudo(fixture: unknown, username: string): object {
  const copie: unknown = JSON.parse(
    JSON.stringify(fixture),
    (cle: string, valeur: unknown) => (cle === "username" ? username : valeur),
  );
  if (typeof copie !== "object" || copie === null) {
    throw new Error("Fixture illisible");
  }
  return copie;
}

/** Onglet Amis : le coureur suivi et son fil de sorties, tel que l'API le renvoie. */
type Position = [longitude: number, latitude: number];

/**
 * Fil des sorties de l'ami. `vignette` : le tracé que l'API envoie quand il montre sa
 * carte à ses abonnés, posé sur la sortie ouverte par les tests.
 */
function preparerFilDesSorties(
  username = coureur.username,
  vignette: Position[][] | null = null,
) {
  cy.intercept("GET", "**/api/friends", {
    friends: [{ ...coureur, username }],
  });
  cy.intercept("GET", "**/api/friends/suggestions", { suggestions: [] });
  cy.fixture<{ activities: { id: string; trace: Position[][] | null }[] }>(
    "friend-activities.json",
  ).then((fil) => {
    const activities = fil.activities.map((sortie) =>
      sortie.id === sortieAmiId ? { ...sortie, trace: vignette } : sortie,
    );
    cy.intercept(
      "GET",
      "**/api/friends/activities*",
      avecPseudo({ ...fil, activities }, username),
    );
  });
}

/**
 * Détail de la sortie de l'ami quand il montre sa carte : chaque point de la série prend
 * une position, sur une ligne vers l'est depuis le premier point visible.
 */
function avecCarteMontree(detail: {
  activity: { series: (number | null)[][][] };
}) {
  const series = detail.activity.series.map((portion) =>
    portion.map(([secondes, metres, altitude, vitesse]) => [
      secondes,
      metres,
      altitude,
      vitesse,
      2.2985 + (metres ?? 0) / 71_700,
      49.8945,
    ]),
  );
  return { ...detail, activity: { ...detail.activity, series } };
}

function carteDeLaSortie() {
  return cy
    .get('[aria-label="Sorties de mes amis"]')
    .find(`a[href="${sortieAmiPath}"]`);
}

/** Les pages Ionic quittées restent montées : seules comptent celles de l'écran affiché. */
function statistiquesDeLaSortie() {
  return cy.get('[aria-label="Statistiques de la sortie"]:visible');
}

function verifierOngletActivites() {
  cy.location("pathname").should("eq", "/amis");
  cy.location("search").should("eq", "?onglet=activites");
  cy.contains('[role="tab"]', "Activités des amis").should(
    "have.attr",
    "aria-selected",
    "true",
  );
}

/** Le texte est coupé par des points de suspension au lieu d'élargir la page. */
function verifierTronque($texte: JQuery<HTMLElement>) {
  const texte = $texte[0];
  expect(texte.scrollWidth, "largeur du texte").to.be.greaterThan(
    texte.clientWidth,
  );
  expect(getComputedStyle(texte).textOverflow).to.equal("ellipsis");
}

/** Ni la page ni le contenu défilant de l'écran affiché ne débordent en largeur. */
function verifierSansDefilementHorizontal() {
  cy.document().should((doc) => {
    const { scrollWidth, clientWidth } = doc.documentElement;
    expect(scrollWidth, "largeur de la page").to.be.at.most(clientWidth);
  });
  cy.get("ion-content:visible")
    .should("have.length", 1)
    .shadow()
    .find(".inner-scroll")
    .should(($defilement) => {
      const { scrollWidth, clientWidth } = $defilement[0];
      expect(scrollWidth, "largeur du contenu").to.be.at.most(clientWidth);
    });
}

function preparerConversation() {
  const dernierMessage = {
    id: "sortie",
    text: "Sortie au parc ?",
    senderId: peer.id,
    createdAt: "2026-11-30T10:00:00.000Z",
  };
  cy.intercept("GET", "**/api/friends", { friends: [peer] });
  cy.intercept("GET", "**/api/friends/suggestions", { suggestions: [] });
  cy.intercept("GET", "**/api/players?*", {
    players: [{ ...peer, following: true }],
  });
  cy.intercept("GET", peerApi, profilePayload(true, true));
  cy.intercept("GET", `${peerApi}/messages`, {
    messages: [dernierMessage],
    nextCursor: null,
  });
  cy.intercept("GET", "**/api/messages/inbox", {
    conversations: [{ peer, lastMessage: dernierMessage, unreadCount: 0 }],
    nextCursor: null,
  });
}

describe("Découverte et conversation entre amis", () => {
  beforeEach(() => {
    cy.viewport(320, 720);
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/notifications*", {
      notifications: [],
      unreadCount: 0,
    });
    cy.intercept("GET", "**/api/friends/activities*", { activities: [] });
    cy.intercept("GET", "**/api/friends/leaderboard*", { leaderboard: [] });
    cy.intercept("GET", "**/api/players?*", { players: [] });
    cy.intercept("GET", "**/api/messages/unread-count", { unreadCount: 0 });
    cy.intercept("PUT", `${peerApi}/messages/read-state`, { statusCode: 204 });
    cy.intercept("GET", `${peerApi}/achievements`, showcase);
  });

  it("revient à l’accueil depuis la boîte ouverte sur le profil personnel", () => {
    preparerConversation();
    visit("/profil");
    cy.get('[aria-label="Mon Profil"] .top-bar-avatar').should(($avatar) => {
      const { width, height } = $avatar[0].getBoundingClientRect();
      expect(width).to.equal(32);
      expect(height).to.equal(width);
    });
    cy.get('[aria-label="Messages"]').click();
    // Flèche seule, comme dans les Paramètres : la destination est dans le nom accessible.
    boutonRetour("Retour à l’accueil").should("have.text", "");
    cy.get('[aria-label="Conversations"] a').click();
    ouvrirProfilDepuisDiscussion();
    cy.reload();
    boutonRetour("Retour à la conversation").click();
    boutonRetour("Retour aux messages").click();
    boutonRetour("Retour à l’accueil").click();
    cy.location("pathname").should("eq", "/accueil");
  });

  it("revient aux amis depuis la boîte ouverte sur la page Amis", () => {
    preparerConversation();
    visit("/amis");
    cy.get(".friends-header ion-back-button").should("not.exist");
    cy.get('[aria-label="Messages"]').click();
    boutonRetour("Retour aux amis").click();
    cy.location("pathname").should("eq", "/amis");
  });

  it("revient directement à l’accueil depuis Messages, y compris après une discussion", () => {
    preparerConversation();
    visit("/accueil");
    cy.get('[aria-label="Messages"]').click();
    boutonRetour("Retour à l’accueil").click();
    cy.location("pathname").should("eq", "/accueil");
    cy.get('[aria-label="Messages"]:visible').click();
    cy.get('[aria-label="Conversations"] a').click();
    cy.contains("Sortie au parc ?").should("be.visible");

    boutonRetour("Retour aux messages")
      .should("have.text", "")
      .should(($bouton) => {
        const { width, height } = $bouton[0].getBoundingClientRect();
        expect(width).to.be.at.least(44);
        expect(height).to.be.at.least(44);
      })
      .click();
    cy.location("pathname").should("eq", "/messages");
    cy.get('[aria-label="Conversations"] a').should("be.visible");
    boutonRetour("Retour à l’accueil").click();
    cy.location("pathname").should("eq", "/accueil");
  });

  it("rouvre la liste des amis après une conversation quittée par le retour du navigateur", () => {
    preparerConversation();
    visit("/accueil");
    cy.get('[aria-label="Messages"]:visible').click();
    cy.get('[aria-label="Conversations"] a').click();
    cy.contains("Sortie au parc ?").should("be.visible");
    ouvrirProfilDepuisDiscussion();

    // Flèche du navigateur ou geste du téléphone, sans les boutons de l’appli.
    cy.go("back");
    cy.location("pathname").should("eq", `${peerPath}/messages`);
    cy.go("back");
    cy.location("pathname").should("eq", "/messages");
    cy.go("back");
    cy.location("pathname").should("eq", "/accueil");

    cy.get('ion-tab-button[tab="amis"]').click();
    cy.location("pathname").should("eq", "/amis");
    cy.get('ion-searchbar input[aria-label="Rechercher un joueur"]').should(
      "be.visible",
    );
  });

  it("centre le nom de l’ami dans la conversation et le titre de son profil", () => {
    preparerConversation();
    visit(`${peerPath}/messages`);
    cy.get(`a[aria-label="Voir le profil de ${peer.username}"]:visible`);
    verifierTitreCentre();

    ouvrirProfilDepuisDiscussion();
    verifierTitreCentre();

    // Profil ouvert depuis l'onglet Amis : retour « Amis » et menu du joueur.
    visit(peerPath);
    cy.contains("h1", peer.username).should("be.visible");
    verifierTitreCentre();
  });

  it("revient au profil puis à la recherche d’amis en gardant le pseudo saisi", () => {
    preparerConversation();
    visit("/amis");
    cy.get('ion-searchbar input[aria-label="Rechercher un joueur"]').type(
      peer.username,
    );
    cy.get('[aria-label="Résultats de recherche"] a').click();
    profileButton("Discuter").click();
    cy.contains("Sortie au parc ?").should("be.visible");

    ouvrirProfilDepuisDiscussion();
    boutonRetour("Retour à la conversation").click();
    cy.contains("Sortie au parc ?").should("be.visible");

    boutonRetour("Retour au profil").click();
    cy.location("pathname").should("eq", peerPath);
    cy.contains("h1", peer.username).should("be.visible");
    boutonRetour("Retour aux amis").click();
    cy.location("pathname").should("eq", "/amis");
    cy.get("ion-searchbar input").should("have.value", peer.username);
    cy.get('[aria-label="Résultats de recherche"] a').should("be.visible");
  });

  it("retrouve la discussion après avoir consulté le profil depuis un lien direct", () => {
    cy.viewport(1280, 800);
    preparerConversation();
    visit(`${peerPath}/messages`);
    ouvrirProfilDepuisDiscussion();
    profileButton("Reprendre la discussion").click();
    cy.contains("Sortie au parc ?").should("be.visible");
    ouvrirProfilDepuisDiscussion();
    cy.reload();
    cy.contains("h1", peer.username).should("be.visible");

    boutonRetour("Retour à la conversation").focus();
    cy.focused().should(($bouton) => {
      expect($bouton.attr("aria-label")).to.equal("Retour à la conversation");
      expect($bouton[0].matches(":focus-visible")).to.equal(true);
    });
    boutonRetour("Retour à la conversation").click();
    cy.location("pathname").should("eq", `${peerPath}/messages`);
    cy.contains("Sortie au parc ?").should("be.visible");
    boutonRetour("Retour aux messages").click();
    cy.location("pathname").should("eq", "/messages");
    cy.get('[aria-label="Conversations"] a').should("be.visible");
    boutonRetour("Retour aux amis").click();
    cy.location("pathname").should("eq", "/amis");
  });

  it("distingue une panne d’une liste vide puis ouvre un profil et retrouve le suivi après relance", () => {
    let following = false;
    let suggestionsAvailable = false;
    let suggestionsUnavailable = true;
    cy.intercept("GET", "**/api/friends", (req) =>
      req.reply({ friends: following ? [peer] : [] }),
    );
    cy.intercept("GET", "**/api/friends/suggestions", (req) => {
      if (suggestionsUnavailable) {
        req.reply(503, { error: "Service indisponible" });
        return;
      }
      req.reply({
        suggestions:
          suggestionsAvailable && !following
            ? [{ ...peer, reason: "main-zone", activityCount: 2 }]
            : [],
      });
    });
    cy.intercept("GET", peerApi, (req) =>
      req.reply(profilePayload(following, false)),
    );
    cy.intercept("PUT", peerApi, (req) => {
      following = true;
      req.reply(204);
    });
    cy.intercept("DELETE", peerApi, (req) => {
      following = false;
      req.reply(204);
    });

    visit("/amis");
    cy.contains(
      '[role="alert"]',
      "Impossible de charger les suggestions.",
    ).should("be.visible");
    cy.then(() => {
      suggestionsUnavailable = false;
    });
    cy.contains("button", "Réessayer").click();
    cy.contains("Pas de nouvelle suggestion").should("be.visible");
    cy.then(() => {
      suggestionsAvailable = true;
    });
    cy.reload();
    cy.get('[aria-label="Suggestions"]').find(`a[href="${peerPath}"]`).click();
    cy.contains("h1", peer.username).should("be.visible");
    profileButton(/^Suivre$/).click();
    profileButton("Ne plus suivre").should("be.visible");
    cy.reload();
    profileButton("Ne plus suivre").click();
    profileButton(/^Suivre$/).should("be.visible");
    cy.reload();
    profileButton(/^Suivre$/).should("be.visible");
  });

  it("ouvre la conversation, conserve un envoi en échec et retrouve l’historique après relance", () => {
    const history = [
      {
        id: "premier",
        text: "Sortie au parc ?",
        senderId: peer.id,
        createdAt: "2026-11-30T10:00:00.000Z",
      },
    ];
    let acceptedKey: string;
    cy.intercept("GET", peerApi, profilePayload(true, true));
    cy.intercept("GET", `${peerApi}/messages`, (req) =>
      req.reply({ messages: history, nextCursor: null }),
    );
    cy.intercept("POST", `${peerApi}/messages`, (req) => {
      expect(req.body.clientMessageId).to.equal(acceptedKey);
      req.reply(201, { message: history[1] });
    });
    cy.intercept(
      { method: "POST", url: `${peerApi}/messages`, times: 1 },
      (req) => {
        acceptedKey = req.body.clientMessageId;
        history.push({
          id: "deuxieme",
          text: req.body.text,
          senderId: "ux-player",
          createdAt: "2026-11-30T10:01:00.000Z",
        });
        req.reply(503, { error: "Réponse d’envoi indisponible" });
      },
    );

    visit(peerPath);
    profileButton("Discuter").click();
    cy.contains("Sortie au parc ?").should("be.visible");
    cy.get('button[aria-label="Envoyer"]').should("be.disabled");
    cy.get("textarea").type("Oui, à samedi !");
    cy.get('button[aria-label="Envoyer"]').click();
    cy.contains('[role="alert"]', "Message non confirmé").should("be.visible");
    cy.get("textarea").should("have.value", "Oui, à samedi !");
    cy.get('button[aria-label="Réessayer l’envoi"]').click();
    cy.contains("Oui, à samedi !").should("be.visible");
    cy.reload();
    cy.get(
      '[aria-label="Messages de la conversation"] [data-message-side]',
    ).should(($messages) => {
      expect($messages).to.have.length(2);
      expect($messages.eq(0)).to.contain.text("Sortie au parc ?");
      expect($messages.eq(1)).to.contain.text("Oui, à samedi !");
    });
    cy.document().should((doc) => {
      expect(doc.documentElement.scrollWidth).to.equal(320);
    });
  });

  it("affiche le badge à l’arrivée, ouvre la boîte et distingue les deux côtés de la conversation", () => {
    const received = {
      id: "recu",
      text: "Rendez-vous au parc ?",
      senderId: peer.id,
      createdAt: "2026-11-30T10:00:00.000Z",
    };
    const mine = {
      id: "envoye",
      text: "Oui, à 9 h !",
      senderId: "ux-player",
      createdAt: "2026-11-30T10:01:00.000Z",
    };
    let unreadCount = 1;
    cy.intercept("GET", "**/api/messages/unread-count", (req) =>
      req.reply({ unreadCount }),
    );
    cy.intercept("GET", "**/api/messages/inbox", (req) =>
      req.reply({
        conversations: [{ peer, lastMessage: mine, unreadCount }],
        nextCursor: null,
      }),
    );
    cy.intercept("GET", peerApi, profilePayload(true, true));
    cy.intercept("GET", `${peerApi}/messages`, {
      messages: [received, mine],
      nextCursor: null,
    });
    cy.intercept("PUT", `${peerApi}/messages/read-state`, (req) => {
      expect(req.body.through).to.equal(mine.id);
      unreadCount = 0;
      req.reply(204);
    }).as("messageLu");

    visit("/accueil");
    cy.get('[aria-label="Messages, 1 message non lu"]').should("be.visible");
    cy.contains(".sq-toast", "Tu as 1 message non lu.").should("be.visible");
    cy.contains(".sq-toast button", "Ouvrir").click();
    cy.location("pathname").should("eq", "/messages");
    cy.get('[aria-label="Conversations"] a')
      .should("have.class", "message-thread-unread")
      .click();
    cy.wait("@messageLu");
    // Comme sur Instagram, le nom n’est plus affiché sous les bulles :
    // seul un texte masqué le lit aux lecteurs d’écran.
    cy.contains(
      '[data-message-side="received"] .sq-visually-hidden',
      peer.username,
    ).should("exist");
    cy.contains('[data-message-side="own"] .sq-visually-hidden', "Toi").should(
      "exist",
    );
    cy.get('[aria-label="Messages de la conversation"]').should(($history) => {
      const receivedBubble = $history
        .find('[data-message-side="received"] .friend-chat-bubble')
        .get(0);
      const sentBubble = $history
        .find('[data-message-side="own"] .friend-chat-bubble')
        .get(0);
      expect(receivedBubble.getBoundingClientRect().left).to.be.lessThan(
        sentBubble.getBoundingClientRect().left,
      );
    });
    boutonRetour("Retour aux messages").click();
    cy.location("pathname").should("eq", "/messages");
    boutonRetour("Retour à l’accueil").click();
    cy.location("pathname").should("eq", "/accueil");
    cy.get('[aria-label="Messages"]').should("be.visible");
    cy.get('[aria-label^="Messages,"]').should("not.exist");
  });

  it("ouvre le profil depuis une bulle, les membres et les résultats de recherche", () => {
    cy.intercept("GET", "**/api/friends", { friends: [peer] });
    cy.intercept("GET", "**/api/friends/suggestions", { suggestions: [] });
    cy.intercept("GET", "**/api/players?*", {
      players: [{ ...peer, following: true }],
    });
    cy.intercept("GET", peerApi, profilePayload(true, false));
    const openProfile = (area: string) => {
      cy.get(`[aria-label="${area}"]`).find(`a[href="${peerPath}"]`).click();
      cy.location("pathname").should("eq", peerPath);
      cy.contains("h1", peer.username).should("be.visible");
      cy.contains("Membre depuis novembre 2026").should("be.visible");
      cy.contains(".sq-profile-counter span", "Abonnés")
        .parent()
        .should("contain.text", "4");
      cy.contains("h2", "Points de progression").should("be.visible");
      cy.contains(".sq-profile-counter span", "Niveau")
        .parent()
        .should("contain.text", "3");
      cy.contains("7,4 km").should("be.visible");
      cy.contains(".friend-trophy", "Chèvre des montagnes")
        .scrollIntoView()
        .should("be.visible")
        .and("contain.text", "Rare · Trail");
      // Espace insécable entre la valeur et l'unité.
      cy.contains(".friend-exploits div", "Plus longue sortie").should(
        "contain.text",
        "21,4\u00a0km",
      );
    };

    visit("/amis");
    openProfile("Mes amis");

    visit("/amis");
    cy.get('[aria-label="Membres"]')
      .contains("ion-button", "Ne plus suivre")
      .should("be.visible");
    openProfile("Membres");

    visit("/amis");
    cy.get("ion-searchbar").find("input").type(peer.username);
    openProfile("Résultats de recherche");
  });

  it("adapte la palette et le mode sombre des Amis et du profil public sans rechargement", () => {
    cy.intercept("GET", "**/api/friends", { friends: [peer] });
    cy.intercept("GET", "**/api/friends/suggestions", { suggestions: [] });
    cy.intercept("GET", peerApi, profilePayload(true, true));
    const pageActive = ".ion-page:not(.ion-page-hidden)";
    const iconeDeSection = () =>
      cy.get(`${pageActive} .friends-section-icon`).first();
    const ouvrirProfil = () => {
      cy.get('[aria-label="Mes amis"]').find(`a[href="${peerPath}"]`).click();
      cy.contains("h1", peer.username).should("be.visible");
    };
    const verifierProfil = (anneau: string, accent: string) => {
      cy.get(
        `${pageActive} .friend-profile-hero .sq-profile-avatar-ring`,
      ).should("have.css", "border-top-color", anneau);
      cy.get(
        `${pageActive} .friend-profile-hero .sq-profile-meta-row ion-icon`,
      ).should("have.css", "color", accent);
    };
    const ouvrirParametres = () => {
      boutonRetour("Retour aux amis").click();
      cy.get(
        `${pageActive} ion-button.top-bar-action-btn[aria-label="Paramètres"]`,
      ).click();
      cy.location("pathname").should("eq", "/parametres");
      cy.get(`${pageActive} a[href="/parametres/apparence"]`).click();
      cy.location("pathname").should("eq", "/parametres/apparence");
    };
    const retournerAuxAmis = () => {
      cy.go("back");
      cy.location("pathname").should("eq", "/parametres");
      cy.go("back");
      cy.location("pathname").should("eq", "/amis");
    };

    cy.visit("/amis", {
      onBeforeLoad: (win) => {
        win.localStorage.setItem("stride_session_token", "fixture");
        win.localStorage.setItem("stride_theme_preference", "light");
        win.localStorage.setItem("stride_color_palette", "lime-frost");
      },
    });
    // En clair, l'accent de Lime Frost est un vert foncé lisible (#3f6212, #215) ; l'anneau
    // de l'avatar garde le lime de la couleur principale.
    iconeDeSection().should("have.css", "color", "rgb(63, 98, 18)");
    ouvrirProfil();
    verifierProfil("rgb(175, 243, 62)", "rgb(63, 98, 18)");

    ouvrirParametres();
    cy.contains('[role="radio"]', "Violet Bloom").click();
    cy.get("html").should("have.attr", "data-palette", "violet-bloom");
    retournerAuxAmis();
    // L'onglet Amis est resté monté pendant le passage par les paramètres.
    iconeDeSection().should("have.css", "color", "rgb(87, 36, 214)");
    ouvrirProfil();
    verifierProfil("rgb(112, 51, 255)", "rgb(87, 36, 214)");

    ouvrirParametres();
    cy.contains("ion-toggle", "Mode sombre").click({
      scrollBehavior: "center",
    });
    cy.get("html").should("have.attr", "data-theme", "dark");
    retournerAuxAmis();
    iconeDeSection().should("have.css", "color", "rgb(169, 138, 255)");
    ouvrirProfil();
    verifierProfil("rgb(140, 92, 255)", "rgb(169, 138, 255)");
  });

  it("envoie avec Entrée, va à la ligne avec Maj+Entrée et garde le champ actif", () => {
    const history = [
      {
        id: "premier",
        text: "Sortie au parc ?",
        senderId: peer.id,
        createdAt: "2026-11-30T10:00:00.000Z",
      },
    ];
    preparerConversation();
    cy.intercept("GET", `${peerApi}/messages`, (req) =>
      req.reply({ messages: history, nextCursor: null }),
    );
    cy.intercept("POST", `${peerApi}/messages`, (req) => {
      const message = {
        id: `envoi-${history.length}`,
        text: req.body.text,
        senderId: "ux-player",
        createdAt: "2026-11-30T10:01:00.000Z",
      };
      history.push(message);
      req.reply(201, { message });
    }).as("envoi");

    visit(`${peerPath}/messages`);
    cy.contains("Sortie au parc ?").should("be.visible");
    cy.get("textarea").should("have.attr", "enterkeyhint", "send");
    cy.get("textarea").type("Départ 9 h{shift}{enter}");
    cy.get("textarea").type("au kiosque");
    cy.get("textarea").should("have.value", "Départ 9 h\nau kiosque");
    cy.get("@envoi.all").should("have.length", 0);

    cy.get("textarea").type("{enter}");
    cy.wait("@envoi")
      .its("request.body.text")
      .should("eq", "Départ 9 h\nau kiosque");
    cy.get("textarea").should("have.value", "").and("have.focus");
    cy.contains(".friend-chat-bubble", "au kiosque").should("be.visible");
    cy.get("@envoi.all").should("have.length", 1);
  });

  it("affiche « … écrit » puis le nouveau message dès les signaux du flux temps réel", () => {
    const history = [
      {
        id: "premier",
        text: "Sortie au parc ?",
        senderId: peer.id,
        createdAt: "2026-11-30T10:00:00.000Z",
      },
    ];
    const reponse = {
      id: "reponse",
      text: "Je pars dans 10 minutes",
      senderId: peer.id,
      createdAt: "2026-11-30T10:02:00.000Z",
    };
    const flux = (...signaux: object[]) => ({
      statusCode: 200,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      },
      body: [": connecté", ...signaux.map((s) => `data: ${JSON.stringify(s)}`)]
        .map((ligne) => `${ligne}\n\n`)
        .join(""),
    });
    preparerConversation();
    cy.intercept("GET", `${peerApi}/messages`, (req) =>
      req.reply({ messages: history, nextCursor: null }),
    );
    cy.intercept("POST", `${peerApi}/typing`, { statusCode: 204 }).as("jEcris");
    // Le serveur simulé ferme chaque flux aussitôt : le client se reconnecte après 1 s.
    // Premier flux, servi une fois la conversation ouverte (le flux s'ouvre dès le lancement
    // de l'application) : Camille écrit. Les suivants : sa réponse est arrivée.
    let connexions = 0;
    cy.intercept("GET", "**/api/messages/events", (req) => {
      connexions += 1;
      if (connexions === 1) {
        req.reply({
          ...flux({ type: "typing", peerId: peer.id }),
          delay: 2000,
        });
        return;
      }
      if (!history.includes(reponse)) history.push(reponse);
      req.reply(flux({ type: "conversation", peerId: peer.id }));
    }).as("flux");

    visit(`${peerPath}/messages`);
    cy.contains("Sortie au parc ?").should("be.visible");
    cy.wait("@flux")
      .its("request.headers.authorization")
      .should("eq", "Bearer fixture");

    cy.get(".friend-chat-typing")
      .should("be.visible")
      .and("have.attr", "aria-hidden", "true")
      .find(".friend-chat-typing-dot")
      .should("have.length", 3);
    cy.contains('[role="status"]', `${peer.username} écrit…`).should("exist");

    // Bien avant le relevé de secours de 5 s : la réponse remplace « … écrit ».
    cy.contains(".friend-chat-bubble", "Je pars dans 10 minutes", {
      timeout: 4000,
    }).should("be.visible");
    cy.get(".friend-chat-typing").should("not.exist");

    // Ma saisie prévient Camille une seule fois toutes les 3 s.
    cy.get("textarea").type("J’arrive");
    cy.wait("@jEcris");
    cy.get("@jEcris.all").should("have.length", 1);
  });

  it("présente les suggestions en cartes et suit un joueur depuis sa carte", () => {
    let following = false;
    const longName = "Jean-Eudes-Alexandre-De-La-Tour-D-Auvergne";
    const others = [
      {
        ...peer,
        id: "b7f1f0c2-7d5e-4a4f-9a51-2f0c4f9c1a01",
        username: longName,
        reason: "mutual-friends",
        mutualCount: 3,
        viaUsername: "Lea_Trail",
      },
      {
        ...peer,
        id: "c3a9e1d4-2b6f-4c8e-8f7a-5d1e3b2c4a02",
        username: "Hugo_Bike",
        level: 12,
        reason: "main-zone",
        activityCount: 4,
      },
    ];
    cy.intercept("GET", "**/api/friends", (req) =>
      req.reply({ friends: following ? [peer] : [] }),
    );
    cy.intercept("GET", "**/api/friends/suggestions", (req) =>
      req.reply({
        hasGpsActivity: true,
        suggestions: following
          ? others
          : [{ ...peer, reason: "follows-you" }, ...others],
      }),
    );
    cy.intercept("PUT", peerApi, (req) => {
      following = true;
      req.reply(204);
    }).as("suivi");

    visit("/amis");
    cy.get('[aria-label="Suggestions"] [role="listitem"]').should(
      "have.length",
      3,
    );
    cy.contains('[role="listitem"]', "Suivi par Lea_Trail et 2 autres")
      .find(".friend-suggestion-name")
      .should(($name) => {
        const name = $name[0];
        expect(name.scrollWidth).to.be.greaterThan(name.clientWidth);
        expect(getComputedStyle(name).textOverflow).to.equal("ellipsis");
      });
    cy.document().should((doc) => {
      expect(doc.documentElement.scrollWidth).to.equal(320);
    });

    cy.contains('[aria-label="Suggestions"] [role="listitem"]', "Te suit")
      .contains("ion-button", "Suivre")
      .click();
    cy.wait("@suivi");
    cy.get('[aria-label="Suggestions"] [role="listitem"]').should(
      "have.length",
      2,
    );
    cy.get('[aria-label="Suggestions"]').should("not.contain", peer.username);
    cy.get('[aria-label="Mes amis"]')
      .find(`a[href="${peerPath}"]`)
      .should("be.visible");
  });

  describe("Sorties des amis", () => {
    it("ouvre la sortie d’un ami depuis le fil, sans carte s’il la cache, puis revient au fil", () => {
      cy.viewport(390, 844);
      preparerFilDesSorties();
      cy.intercept("GET", sortieAmiApi, {
        fixture: "friend-activity-detail.json",
      }).as("sortieAmi");

      visit("/amis");
      cy.contains('[role="tab"]', "Activités des amis").click();
      verifierOngletActivites();

      // Pas de vignette : l'ami ne montre pas sa carte à ses abonnés (réglage par défaut).
      carteDeLaSortie().should("be.visible").find("svg").should("not.exist");
      carteDeLaSortie().click({ scrollBehavior: "center" });
      cy.wait("@sortieAmi");

      cy.location("pathname").should("eq", sortieAmiPath);
      cy.contains("h1", "Course à pied").should("be.visible");
      cy.get('a[aria-label="Voir le profil de runner_1, niveau 1"]').should(
        "have.attr",
        "href",
        `/amis/${coureur.id}`,
      );

      // Ni carte ni texte à sa place : la série de l'API n'a aucune position.
      cy.get('svg[aria-label="Tracé de la sortie"]').should("not.exist");
      cy.contains("Aucun tracé GPS disponible").should("not.exist");

      // Les chiffres portent sur toute la sortie.
      statistiquesDeLaSortie()
        .contains("dt", "Distance")
        .next("dd")
        .should("have.text", "1,28 km");
      statistiquesDeLaSortie()
        .contains("dt", "Allure moyenne")
        .next("dd")
        .should("have.text", "5'19\"/km");
      statistiquesDeLaSortie()
        .contains("dt", "Temps en pause")
        .next("dd")
        .should("have.text", "2 min 04 s");
      // Forme courte à l'écran : le libellé donne la forme longue aux lecteurs d'écran.
      statistiquesDeLaSortie()
        .contains("dt", "Points de progression")
        .next("dd")
        .should("have.text", "+14\u00a0pts");
      cy.contains("h2", "Passages par kilomètre")
        .scrollIntoView()
        .should("be.visible");
      cy.contains("section", "Passages par kilomètre")
        .find("tbody tr")
        .should("have.length", 2);

      // Les graphiques gardent leur curseur, sans point placé sur une carte.
      cy.get('[role="slider"][aria-label="Position sur la sortie"]')
        .should("have.attr", "aria-valuetext", "Aucun point choisi")
        .type("{end}", { scrollBehavior: "center" });
      cy.get('[role="slider"]')
        .invoke("attr", "aria-valuetext")
        .should("match", /^1,28 km/);
      cy.get("circle.sq-activity-trace-cursor").should("not.exist");

      // Ni export ni réglage : la sortie n'appartient pas au joueur connecté.
      cy.get('[aria-label="Options de la sortie"]').should("not.exist");
      cy.contains("a", "Régler la carte de tes sorties").should("not.exist");

      boutonRetour("Retour aux activités des amis").click();
      verifierOngletActivites();
      carteDeLaSortie().scrollIntoView().should("be.visible");
    });

    it("montre la carte qu’un ami partage, pastilles aux bouts visibles du tracé", () => {
      cy.viewport(390, 844);
      const vignette: Position[] = Array.from({ length: 12 }, (_, index) => [
        2.2985 + index * 0.0004,
        49.8945 + (index % 3) * 0.0001,
      ]);
      preparerFilDesSorties(coureur.username, [vignette]);
      cy.fixture("friend-activity-detail.json").then((detail) => {
        cy.intercept("GET", sortieAmiApi, avecCarteMontree(detail)).as(
          "sortieAmi",
        );
      });

      visit("/amis");
      cy.contains('[role="tab"]', "Activités des amis").click();
      verifierOngletActivites();

      carteDeLaSortie()
        .find('svg[aria-label="Tracé de la sortie de runner_1"]')
        .should("be.visible")
        .find("polyline.sq-activity-trace-line")
        .should("have.length", 1);
      carteDeLaSortie()
        .find("circle.sq-activity-trace-start, circle.sq-activity-trace-end")
        .should("have.length", 2);
      cy.document().should((doc) => {
        expect(doc.documentElement.scrollWidth).to.equal(390);
      });

      carteDeLaSortie().click({ scrollBehavior: "center" });
      cy.wait("@sortieAmi");
      cy.location("pathname").should("eq", sortieAmiPath);

      cy.get('svg[aria-label="Tracé de la sortie"]:visible')
        .should("be.visible")
        .find("circle.sq-activity-trace-start, circle.sq-activity-trace-end")
        .should("have.length", 2);
      cy.contains("a", "Régler la carte de tes sorties").should("not.exist");

      // Le curseur des graphiques se place sur la carte partagée.
      cy.get('[role="slider"][aria-label="Position sur la sortie"]').type(
        "{end}",
        { scrollBehavior: "center" },
      );
      cy.get('svg[aria-label="Tracé de la sortie"]:visible')
        .find("circle.sq-activity-trace-cursor")
        .should("exist");
    });

    it("annonce une sortie introuvable et ramène aux activités des amis", () => {
      preparerFilDesSorties();
      cy.intercept("GET", sortieAmiApi, {
        statusCode: 404,
        body: { error: "Sortie introuvable." },
      }).as("sortieAmi");

      visit(sortieAmiPath);
      cy.wait("@sortieAmi");
      cy.contains("h1", "Sortie introuvable").should("be.visible");
      cy.get('svg[aria-label="Tracé de la sortie"]').should("not.exist");
      cy.get('[aria-label="Statistiques de la sortie"]').should("not.exist");

      boutonRetour("Retour aux activités des amis").click();
      verifierOngletActivites();
      carteDeLaSortie().should("exist");
    });

    it("tronque un pseudo très long sans défilement horizontal à 320 px, dans le fil comme dans le détail", () => {
      cy.viewport(320, 720);
      preparerFilDesSorties(pseudoLong);
      cy.fixture<unknown>("friend-activity-detail.json").then((detail) => {
        cy.intercept("GET", sortieAmiApi, avecPseudo(detail, pseudoLong));
      });

      visit("/amis?onglet=activites");
      cy.get('[aria-label="Sorties de mes amis"] [role="listitem"]').should(
        "have.length",
        3,
      );
      carteDeLaSortie().contains("h3", pseudoLong).should(verifierTronque);
      verifierSansDefilementHorizontal();

      carteDeLaSortie().click({ scrollBehavior: "center" });
      cy.contains("h1", "Course à pied").should("be.visible");
      cy.get(`a[aria-label="Voir le profil de ${pseudoLong}, niveau 1"]`)
        .contains(pseudoLong)
        .should(verifierTronque);
      cy.get('[role="slider"]').should("exist");
      verifierSansDefilementHorizontal();
    });
  });
});

/*
 * Discussions de groupe entre amis réciproques, API simulée. Le joueur connecté est celui de
 * ux-player.json ; l'état des groupes vit dans le test et chaque réponse le relit.
 */
interface JoueurReduit {
  id: string;
  username: string;
  avatarUrl: string | null;
  equippedFrame: string | null;
}

interface MessageDeGroupe {
  id: string;
  type: "text" | "created" | "member_added" | "member_left" | "renamed";
  sender: JoueurReduit;
  target: JoueurReduit | null;
  text: string | null;
  createdAt: string;
}

const groupeId = "3f6d2a1b-8c4e-4b7a-9d2f-6e1c0b5a4d39";
const groupeApi = `**/api/group-chats/${groupeId}`;
const groupePath = `/messages/groupes/${groupeId}`;
const moi: JoueurReduit = {
  id: "ux-player",
  username: "Audit",
  avatarUrl: null,
  equippedFrame: null,
};
const lea: JoueurReduit = {
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  avatarUrl: null,
  equippedFrame: null,
};
const hugo: JoueurReduit = {
  id: "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d",
  username: "Hugo",
  avatarUrl: null,
  equippedFrame: null,
};
const sam: JoueurReduit = {
  id: "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8",
  username: "Sam",
  avatarUrl: null,
  equippedFrame: null,
};
const groupeCreeLe = "2026-12-06T08:00:00.000Z";

/** Joueur complet, comme dans GET /api/friends/mutual et le détail d'un groupe. */
function joueurComplet(joueur: JoueurReduit) {
  return {
    ...joueur,
    level: 4,
    experience: 1200,
    createdAt: "2026-10-01T00:00:00.000Z",
    practicedSport: null,
    accountVisibility: "public",
  };
}

/** Résumé annoncé du choix d'amis, dans le pied de la page de création. */
function resumeDeLaCreation() {
  return pageAffichee().find(".group-chat-create-summary");
}

function detailDuGroupe(nom: string, membres: JoueurReduit[]) {
  return {
    id: groupeId,
    name: nom,
    createdAt: groupeCreeLe,
    members: [moi, ...membres].map((joueur) => ({
      player: joueurComplet(joueur),
      joinedAt: groupeCreeLe,
      isMe: joueur.id === moi.id,
    })),
  };
}

function resumeDuGroupe(
  nom: string,
  membres: JoueurReduit[],
  dernier: MessageDeGroupe | null,
  unreadCount = 0,
) {
  return {
    id: groupeId,
    name: nom,
    memberCount: membres.length + 1,
    members: membres.slice(0, 3),
    lastMessage: dernier,
    unreadCount,
  };
}

function evenementCree(nom: string): MessageDeGroupe {
  return {
    id: "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
    type: "created",
    sender: moi,
    target: null,
    text: nom,
    createdAt: groupeCreeLe,
  };
}

function messageDe(
  auteur: JoueurReduit,
  id: string,
  text: string,
  createdAt: string,
): MessageDeGroupe {
  return { id, type: "text", sender: auteur, target: null, text, createdAt };
}

describe("Discussions de groupe", () => {
  beforeEach(() => {
    cy.viewport(390, 844);
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/notifications*", {
      notifications: [],
      unreadCount: 0,
    });
    cy.intercept("GET", "**/api/friends/activities*", { activities: [] });
    cy.intercept("GET", "**/api/friends/leaderboard*", { leaderboard: [] });
    cy.intercept("GET", "**/api/messages/unread-count", {
      unreadCount: 0,
      groupUnreadCount: 0,
    });
    cy.intercept("GET", "**/api/messages/inbox", {
      conversations: [],
      nextCursor: null,
    });
    cy.intercept("GET", "**/api/friends/mutual", {
      friends: [hugo, lea, sam].map(joueurComplet),
    });
    cy.intercept("PUT", `${groupeApi}/read-state`, { statusCode: 204 });
  });

  it("crée un groupe avec deux amis depuis l’onglet Groupes vide, puis y discute", () => {
    const nom = "Sortie du dimanche";
    let groupes: object[] = [];
    const messages: MessageDeGroupe[] = [];
    cy.intercept("GET", "**/api/group-chats", (req) =>
      req.reply({ groups: groupes }),
    ).as("groupes");
    cy.intercept("POST", "**/api/group-chats", (req) => {
      expect(req.body.name).to.equal(nom);
      expect(req.body.clientGroupId).to.match(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect([...req.body.memberIds].sort()).to.deep.equal(
        [hugo.id, lea.id].sort(),
      );
      // Lea écrit aussitôt : sa bulle suit l'événement de création.
      messages.push(
        evenementCree(nom),
        messageDe(
          lea,
          "6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d",
          "Rendez-vous au parc à 9 h",
          "2026-12-06T08:05:00.000Z",
        ),
      );
      groupes = [resumeDuGroupe(nom, [hugo, lea], messages[1])];
      req.reply(201, { group: detailDuGroupe(nom, [hugo, lea]) });
    }).as("creation");
    cy.intercept("GET", groupeApi, (req) =>
      req.reply({ group: detailDuGroupe(nom, [hugo, lea]) }),
    );
    cy.intercept("GET", `${groupeApi}/messages*`, (req) =>
      req.reply({ messages, nextCursor: null }),
    );
    cy.intercept("POST", `${groupeApi}/messages`, (req) => {
      const message = messageDe(
        moi,
        "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
        req.body.text,
        "2026-12-06T08:06:00.000Z",
      );
      messages.push(message);
      groupes = [resumeDuGroupe(nom, [hugo, lea], message)];
      req.reply(201, { message });
    }).as("envoi");

    visit("/messages?onglet=groupes");
    ongletMessagerie("Groupes").should("have.attr", "aria-selected", "true");
    cy.wait("@groupes");
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");
    pageAffichee().contains("a", "Créer un groupe").click();

    cy.location("pathname").should("eq", "/messages/groupes/nouveau");
    pageAffichee().contains("ion-title", "Nouveau message").should("exist");
    resumeDeLaCreation().should("have.text", "Aucun ami choisi.");
    caseDeLAmi("Lea").check();
    resumeDeLaCreation().should("have.text", "Conversation avec Lea.");
    boutonDeLaPage("Discuter").should("exist");
    caseDeLAmi("Hugo").check();
    resumeDeLaCreation()
      .invoke("text")
      .should("match", /^2\samis choisis\s:\sgroupe de 3\smembres avec toi\.$/);
    // Le nom n'apparaît qu'à partir de deux amis choisis.
    champDeLaPage("Nom du groupe (facultatif)").type(nom);
    boutonDeLaPage("Créer le groupe").click();
    cy.wait("@creation");

    cy.location("pathname").should("eq", groupePath);
    pageAffichee()
      .find(`a[aria-label^="Infos du groupe ${nom}"]`)
      .should("be.visible");
    evenementDuGroupe(/^Tu as créé le groupe «\sSortie du dimanche\s»$/).should(
      "be.visible",
    );
    bulleRecue("Lea", "Rendez-vous au parc à 9 h");

    envoyerMessage("Je serai là");
    cy.wait("@envoi").its("request.body.text").should("eq", "Je serai là");
    bulleEnvoyee("Je serai là");

    boutonRetour("Retour aux groupes").click();
    cy.location("pathname").should("eq", "/messages");
    cy.location("search").should("eq", "?onglet=groupes");
    ligneDuGroupe(nom)
      .find(".group-chat-thread-preview")
      .invoke("text")
      .should("match", /^Toi\s: Je serai là$/);
  });

  it("ouvre Nouveau message depuis l’en-tête, crée un groupe de trois amis et ouvre la conversation privée pour un seul ami", () => {
    const groupes: object[] = [];
    cy.intercept("GET", "**/api/group-chats", { groups: groupes });
    cy.intercept("POST", "**/api/group-chats", (req) => {
      expect(req.body.name).to.equal("Les trois");
      expect(req.body.memberIds).to.deep.equal([lea.id, hugo.id, sam.id]);
      req.reply(201, {
        group: detailDuGroupe("Les trois", [lea, hugo, sam]),
      });
    }).as("creation");
    cy.intercept("GET", groupeApi, {
      group: detailDuGroupe("Les trois", [lea, hugo, sam]),
    });
    cy.intercept("GET", `${groupeApi}/messages*`, {
      messages: [evenementCree("Les trois")],
      nextCursor: null,
    });
    cy.intercept("GET", `**/api/friends/${lea.id}/messages*`, {
      messages: [],
      nextCursor: null,
    });

    visit("/messages?onglet=groupes");
    pageAffichee().find(".messages-create").click();
    cy.location("pathname").should("eq", "/messages/groupes/nouveau");
    cy.location("search").should("eq", "?onglet=groupes");

    caseDeLAmi("Lea").check();
    caseDeLAmi("Hugo").check();
    caseDeLAmi("Sam").check();
    champDeLaPage("Nom du groupe (facultatif)").type("Les trois");
    boutonDeLaPage("Créer le groupe").click();
    cy.wait("@creation");
    cy.location("pathname").should("eq", groupePath);

    // Un seul ami : « Discuter » ouvre la conversation privée, sans créer de groupe.
    visit("/messages/groupes/nouveau");
    caseDeLAmi("Lea").check();
    resumeDeLaCreation().should("have.text", "Conversation avec Lea.");
    boutonDeLaPage("Discuter").click();
    cy.location("pathname").should("eq", `/amis/${lea.id}/messages`);
  });

  it("compte les non-lus des groupes dans la pastille et l’onglet Groupes jusqu’à la lecture", () => {
    const nom = "Sortie du dimanche";
    const recu = messageDe(
      lea,
      "8e2f4a6c-1b3d-4f5e-a7c9-0d2b4f6a8c1e",
      "Rendez-vous devant la mairie.",
      "2026-12-06T08:12:31.402Z",
    );
    let nonLus = 2;
    cy.intercept("GET", "**/api/messages/unread-count", (req) =>
      req.reply({ unreadCount: 0, groupUnreadCount: nonLus }),
    );
    cy.intercept("GET", "**/api/group-chats", (req) =>
      req.reply({
        groups: [resumeDuGroupe(nom, [hugo, lea], recu, nonLus)],
      }),
    );
    cy.intercept("GET", groupeApi, {
      group: detailDuGroupe(nom, [hugo, lea]),
    });
    cy.intercept("GET", `${groupeApi}/messages*`, {
      messages: [evenementCree(nom), recu],
      nextCursor: null,
    });
    cy.intercept("PUT", `${groupeApi}/read-state`, (req) => {
      expect(req.body.through).to.equal(recu.id);
      nonLus = 0;
      req.reply(204);
    }).as("lecture");

    visit("/accueil");
    cy.get('[aria-label="Messages, 2 messages non lus"]').should("be.visible");
    cy.contains(".sq-toast", "Tu as 2 messages non lus.").should("be.visible");
    cy.contains(".sq-toast button", "Ouvrir").click();
    cy.location("pathname").should("eq", "/messages");
    ongletMessagerie("Conversations").should("not.have.attr", "aria-label");
    ongletMessagerie("Groupes").should(
      "have.attr",
      "aria-label",
      "Groupes, 2 messages non lus",
    );
    ouvrirOngletGroupes();
    ligneDuGroupe(nom)
      .should("have.class", "message-thread-unread")
      .and("contain.text", "2 messages non lus")
      .click();

    cy.wait("@lecture");
    bulleRecue("Lea", "Rendez-vous devant la mairie.");
    boutonRetour("Retour aux groupes").click();
    // La pastille se relit toutes les 5 s.
    ligneDuGroupe(nom, { timeout: 10_000 }).should(
      "not.have.class",
      "message-thread-unread",
    );
    ongletMessagerie("Groupes", { timeout: 10_000 }).should(
      "not.have.attr",
      "aria-label",
    );
    boutonRetour("Retour à l’accueil").click();
    cy.get('[aria-label="Messages"]').should("be.visible");
    cy.get('[aria-label^="Messages,"]').should("not.exist");
  });

  it("renomme le groupe, ajoute un ami puis le quitte après confirmation", () => {
    let nom = "Sortie du dimanche";
    let membres = [hugo, lea];
    let present = true;
    cy.intercept("GET", "**/api/group-chats", (req) =>
      req.reply({
        groups: present ? [resumeDuGroupe(nom, membres, null)] : [],
      }),
    );
    cy.intercept("GET", groupeApi, (req) =>
      req.reply({ group: detailDuGroupe(nom, membres) }),
    );
    cy.intercept("PUT", `${groupeApi}/name`, (req) => {
      nom = req.body.name;
      req.reply(204);
    }).as("renommage");
    cy.intercept("POST", `${groupeApi}/members`, (req) => {
      membres = [...membres, sam];
      req.reply(204);
    }).as("ajout");
    cy.intercept("DELETE", `${groupeApi}/members/me`, (req) => {
      present = false;
      req.reply(204);
    }).as("depart");

    visit(`${groupePath}/infos`);
    pageAffichee().contains("h1", nom).should("be.visible");
    pageAffichee()
      .find(".group-chat-identity-facts")
      .invoke("text")
      .should("match", /^3\smembres · créé le 6 décembre 2026$/);

    champDeLaPage("Nom du groupe")
      .should("have.value", nom)
      .clear()
      .type("Sortie du dimanche matin");
    boutonDeLaPage("Renommer le groupe").click();
    cy.wait("@renommage")
      .its("request.body.name")
      .should("eq", "Sortie du dimanche matin");
    pageAffichee()
      .contains('[role="status"]', "Nom du groupe modifié.")
      .should("be.visible");
    pageAffichee().contains("h1", "Sortie du dimanche matin");

    boutonDeLaPage("Ajouter des amis")
      .click()
      .should("have.attr", "aria-expanded", "true");
    caseDeLAmi("Lea").should("be.checked").and("be.disabled");
    caseDeLAmi("Hugo").should("be.checked").and("be.disabled");
    caseDeLAmi("Sam").should("not.be.checked").check();
    boutonDeLaPage("Ajouter au groupe").click();
    cy.wait("@ajout")
      .its("request.body.playerIds")
      .should("deep.equal", [sam.id]);
    pageAffichee()
      .find(".group-chat-add .group-chat-status")
      .invoke("text")
      .should("match", /^1\sami ajouté au groupe\.$/);
    pageAffichee()
      .find('a[aria-label="Voir le profil de Sam"]')
      .should("be.visible");

    // Annuler la confirmation ne quitte pas le groupe.
    boutonDeLaPage("Quitter le groupe").click();
    alerteOuverte()
      .should("contain.text", "Quitter le groupe ?")
      .contains("button", "Annuler")
      .click();
    cy.get("ion-alert:visible").should("not.exist");
    cy.get("@depart.all").should("have.length", 0);

    boutonDeLaPage("Quitter le groupe").click();
    alerteOuverte()
      .should("contain.text", "Tu n’auras plus accès à l’historique")
      .contains("button", "Quitter")
      .click();
    cy.wait("@depart");
    cy.location("pathname").should("eq", "/messages");
    cy.location("search").should("eq", "?onglet=groupes");
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");
  });

  it("ferme une discussion quittée ailleurs (404) et signale un groupe complet (409)", () => {
    const introuvable = { error: "Discussion introuvable." };
    cy.intercept("GET", "**/api/group-chats", { groups: [] });
    cy.intercept("GET", groupeApi, { statusCode: 404, body: introuvable });
    cy.intercept("GET", `${groupeApi}/messages*`, {
      statusCode: 404,
      body: introuvable,
    });

    visit(groupePath);
    pageAffichee()
      .contains("h1", "Discussion introuvable")
      .should("be.visible");
    pageAffichee()
      .contains('[role="alert"]', "tu n’en fais plus partie")
      .should("be.visible");
    pageAffichee().find("textarea").should("not.exist");
    boutonDeLaPage("Voir mes groupes").click();
    cy.location("pathname").should("eq", "/messages");
    cy.location("search").should("eq", "?onglet=groupes");
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");

    // Groupe complet : l'API compte aussi les membres que le joueur ne voit pas.
    const autreId = "5a3c2d6e-0f7b-4a5c-9dbe-6b9f2c4a7eb5";
    cy.intercept("GET", `**/api/group-chats/${autreId}`, {
      group: { ...detailDuGroupe("Club du jeudi", [hugo, lea]), id: autreId },
    }).as("detailComplet");
    cy.intercept("POST", `**/api/group-chats/${autreId}/members`, {
      statusCode: 409,
      body: { error: "Ce groupe est complet." },
    }).as("ajoutRefuse");

    visit(`/messages/groupes/${autreId}/infos`);
    pageAffichee().contains("h1", "Club du jeudi").should("be.visible");
    boutonDeLaPage("Ajouter des amis").click();
    caseDeLAmi("Sam").check();
    boutonDeLaPage("Ajouter au groupe").click();
    cy.wait("@ajoutRefuse");
    pageAffichee()
      .contains('.group-chat-add [role="alert"]', "Ce groupe est complet")
      .should("contain.text", "25 membres au plus.");
    caseDeLAmi("Sam").should("be.checked");
    // Le refus relit les membres, dont le nombre a pu changer.
    cy.get("@detailComplet.all").should("have.length.at.least", 2);
  });
});

/*
 * Répondre, modifier et supprimer un message (appui long, clavier, glissement), API simulée.
 * L'historique vit dans le test ; chaque requête le modifie comme le ferait l'API, puis la
 * relecture de la page récente le renvoie. Les messages datent de quelques minutes : la
 * modification n'est proposée que pendant 15 minutes, d'après l'horloge de l'appareil.
 */
describe("Réponses, modifications et suppressions de messages", () => {
  const ilYA = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();

  /** Bulle de la page affichée qui contient ce texte (jamais une citation). */
  function bulle(texte: string) {
    return pageAffichee()
      .contains("[data-message-side] .friend-chat-bubble", texte)
      .should("have.length", 1);
  }

  function choisirDansLeMenu(action: string) {
    cy.get("ion-action-sheet:visible")
      .should("have.length", 1)
      .contains("button", action)
      .click();
    cy.get("ion-action-sheet:visible").should("not.exist");
  }

  beforeEach(() => {
    cy.viewport(390, 844);
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/notifications*", {
      notifications: [],
      unreadCount: 0,
    });
    cy.intercept("GET", "**/api/friends/activities*", { activities: [] });
    cy.intercept("GET", "**/api/friends/leaderboard*", { leaderboard: [] });
    cy.intercept("GET", "**/api/messages/unread-count", {
      unreadCount: 0,
      groupUnreadCount: 0,
    });
    cy.intercept("GET", `${peerApi}/achievements`, showcase);
    cy.intercept("PUT", `${peerApi}/messages/read-state`, { statusCode: 204 });
    cy.intercept("PUT", `${groupeApi}/read-state`, { statusCode: 204 });
  });

  it("répond depuis le menu, modifie au clavier puis supprime pour tout le monde", () => {
    type Message = {
      id: string;
      senderId: string;
      text: string;
      createdAt: string;
      editedAt: string | null;
      deleted: boolean;
      replyTo: {
        id: string;
        senderId: string;
        text: string | null;
        deleted: boolean;
      } | null;
    };
    const historique: Message[] = [
      {
        id: "question",
        senderId: peer.id,
        text: "Sortie au parc ?",
        createdAt: ilYA(4),
        editedAt: null,
        deleted: false,
        replyTo: null,
      },
      {
        id: "depart",
        senderId: "ux-player",
        text: "Départ 9 h",
        createdAt: ilYA(3),
        editedAt: null,
        deleted: false,
        replyTo: null,
      },
    ];
    preparerConversation();
    cy.intercept("GET", `${peerApi}/messages`, (req) =>
      req.reply({ messages: historique, nextCursor: null }),
    );
    cy.intercept("POST", `${peerApi}/messages`, (req) => {
      const cite = historique.find((item) => item.id === req.body.replyToId);
      const message: Message = {
        id: `envoi-${historique.length}`,
        senderId: "ux-player",
        text: req.body.text,
        createdAt: ilYA(0),
        editedAt: null,
        deleted: false,
        replyTo: cite
          ? {
              id: cite.id,
              senderId: cite.senderId,
              text: cite.text,
              deleted: false,
            }
          : null,
      };
      historique.push(message);
      req.reply(201, { message });
    }).as("envoi");
    cy.intercept("PATCH", `${peerApi}/messages/*`, (req) => {
      const message = historique.find((item) => req.url.endsWith(item.id));
      if (!message) return req.reply(404, { code: "MESSAGE_NOT_FOUND" });
      message.text = req.body.text;
      message.editedAt = ilYA(0);
      req.reply(200, { message });
    }).as("modification");
    // Comme l'API : un message supprimé n'est plus renvoyé.
    cy.intercept("DELETE", `${peerApi}/messages/*`, (req) => {
      const index = historique.findIndex((item) => req.url.endsWith(item.id));
      if (index >= 0) historique.splice(index, 1);
      req.reply(204);
    }).as("suppression");

    visit(`${peerPath}/messages`);

    // Répondre : clic droit (l'appui long d'Android émet le même événement).
    bulle("Sortie au parc ?").trigger("contextmenu");
    choisirDansLeMenu("Répondre");
    pageAffichee()
      .find(".friend-chat-compose-context")
      .should("contain.text", `Réponse à ${peer.username}`)
      .and("contain.text", "Sortie au parc ?");
    pageAffichee().find("textarea#friend-chat-draft").should("have.focus");
    envoyerMessage("Oui, au kiosque");
    cy.wait("@envoi").its("request.body").should("deep.include", {
      text: "Oui, au kiosque",
      replyToId: "question",
    });
    pageAffichee().find(".friend-chat-compose-context").should("not.exist");
    bulle("Oui, au kiosque")
      .closest("li")
      .should("contain.text", `Tu as répondu à ${peer.username}`)
      .find(".friend-chat-quote-text")
      .should("have.text", "Sortie au parc ?");

    // Modifier au clavier : Entrée sur la bulle ouvre son menu.
    bulle("Départ 9 h").focus().type("{enter}");
    choisirDansLeMenu("Modifier");
    pageAffichee()
      .find(".friend-chat-compose-context")
      .should("contain.text", "Modification du message");
    pageAffichee()
      .find("textarea#friend-chat-draft")
      .should("have.value", "Départ 9 h")
      .type(" 30{enter}");
    cy.wait("@modification")
      .its("request.body")
      .should("deep.equal", { text: "Départ 9 h 30" });
    // Comme sur Instagram, « Modifié » s'affiche au-dessus de la bulle.
    bulle("Départ 9 h 30")
      .closest("li")
      .find(".friend-chat-edited")
      .should("have.text", "Modifié")
      .then(($modifie) => {
        const mention = $modifie[0].getBoundingClientRect();
        bulle("Départ 9 h 30").then(($bulle) => {
          expect(mention.bottom).to.be.at.most(
            $bulle[0].getBoundingClientRect().top + 1,
          );
        });
      });
    pageAffichee().find("textarea#friend-chat-draft").should("have.value", "");

    // Supprimer pour tout le monde, après confirmation.
    bulle("Départ 9 h 30").trigger("contextmenu");
    choisirDansLeMenu("Supprimer pour tout le monde");
    alerteOuverte()
      .should("contain.text", "Supprimer ce message pour tout le monde ?")
      .contains("button", "Supprimer")
      .click();
    cy.wait("@suppression");
    // Comme sur Instagram, le message disparaît sans laisser de bulle à sa place.
    pageAffichee()
      .contains("[data-message-side] .friend-chat-bubble", "Départ 9 h 30")
      .should("not.exist");
    pageAffichee().contains("Message supprimé").should("not.exist");
    pageAffichee()
      .find("[data-message-side]")
      .last()
      .should("contain.text", "Oui, au kiosque");
  });

  it("répond dans un groupe en glissant la bulle d’un membre vers la droite", () => {
    const nom = "Sortie du dimanche";
    const messages: object[] = [
      { ...evenementCree(nom), editedAt: null, deleted: false, replyTo: null },
      {
        ...messageDe(
          lea,
          "6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d",
          "Rendez-vous au parc à 9 h",
          ilYA(3),
        ),
        editedAt: null,
        deleted: false,
        replyTo: null,
      },
    ];
    cy.intercept("GET", "**/api/group-chats", {
      groups: [resumeDuGroupe(nom, [hugo, lea], null)],
    });
    cy.intercept("GET", groupeApi, {
      group: detailDuGroupe(nom, [hugo, lea]),
    });
    cy.intercept("GET", `${groupeApi}/messages*`, (req) =>
      req.reply({ messages, nextCursor: null }),
    );
    cy.intercept("POST", `${groupeApi}/messages`, (req) => {
      const message = {
        ...messageDe(
          moi,
          "9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d",
          req.body.text,
          ilYA(0),
        ),
        editedAt: null,
        deleted: false,
        replyTo: {
          id: req.body.replyToId,
          sender: lea,
          text: "Rendez-vous au parc à 9 h",
          state: "visible",
        },
      };
      messages.push(message);
      req.reply(201, { message });
    }).as("envoi");

    visit(groupePath);
    const pointeur = {
      eventConstructor: "PointerEvent",
      pointerType: "touch",
      pointerId: 7,
      isPrimary: true,
    };
    bulle("Rendez-vous au parc à 9 h")
      .trigger("pointerdown", { ...pointeur, clientX: 60, clientY: 300 })
      .trigger("pointermove", { ...pointeur, clientX: 100, clientY: 302 })
      .trigger("pointermove", { ...pointeur, clientX: 160, clientY: 304 })
      .trigger("pointerup", { ...pointeur, clientX: 160, clientY: 304 });

    pageAffichee()
      .find(".friend-chat-compose-context")
      .should("contain.text", "Réponse à Lea");
    envoyerMessage("Je prends le pain");
    cy.wait("@envoi").its("request.body").should("deep.include", {
      text: "Je prends le pain",
      replyToId: "6c8e0a2b-4d6f-4b8a-9c1e-3f5a7c9e1b4d",
    });
    bulleEnvoyee("Je prends le pain")
      .should("contain.text", "Tu as répondu à Lea")
      .find(".friend-chat-quote-text")
      .should("have.text", "Rendez-vous au parc à 9 h");
  });
});
