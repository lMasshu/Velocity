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
