/*
 * Recette des discussions de groupe contre l'API réelle : Lea crée un groupe avec Hugo et Zoe,
 * ses amis réciproques, Zoe lui répond, Lea modifie puis supprime un message, et y ajoute Max. Les tests se suivent et partagent les comptes
 * inscrits dans `before()`, car l'inscription est limitée à 10 par minute et par adresse IP.
 * Chaque parcours visible passe par l'interface ; l'API prépare le reste et vérifie ce que
 * l'écran ne montre pas (non-lus d'un autre compte, suppression du groupe).
 */

import { alerteOuverte } from "../support/equipes";
import {
  boutonDeLaPage,
  bulleEnvoyee,
  bulleRecue,
  caseDeLAmi,
  champDeLaPage,
  envoyerMessage,
  evenementDuGroupe,
  historiqueDuGroupe,
  ligneDuGroupe,
  ongletMessagerie,
  pageAffichee,
} from "../support/groupes";

const API = `${Cypress.expose("apiUrl")}/api`;
const RUN = `${Date.now().toString(36)}${Cypress._.random(1000, 9999)}`;
const MOT_DE_PASSE = "Recette-Groupes-2026!";
const NOM = "Sortie du dimanche";
const RENDEZ_VOUS = "Rendez-vous devant la mairie.";
const REPONSE = "Je serai là.";
const MESSAGE_DE_ZOE = "Partante pour 9 h.";
const MESSAGE_DE_HUGO = "Je prends les cafés.";
const A_CORRIGER = "Départ à 9 h 15.";
const CORRIGE = "Départ à 9 h 30.";
const REPONSE_DE_ZOE = "Parfait, j’y serai.";
const EN_DIRECT = "J’arrive dans cinq minutes.";
// Flux connecté : la conversation ne se relit d'elle-même que toutes les 30 s.
const EN_TEMPS_REEL = { timeout: 4_000 };
// La pastille Messages se relit toutes les 5 s.
const RELEVE = { timeout: 12_000 };

interface Compte {
  id: string;
  username: string;
  token: string;
}

interface MessageLu {
  type: string;
  text: string | null;
  sender: { id: string };
  target: { id: string } | null;
  deleted: boolean;
  replyTo: { id: string; state: string } | null;
}

interface MembreLu {
  player: { id: string };
}

let lea: Compte;
let hugo: Compte;
let zoe: Compte;
let max: Compte;
let groupeId = "";
let clientGroupId = "";

function inscrire(prenom: string): Cypress.Chainable<Compte> {
  const username = `${prenom}_${RUN}`;
  return cy
    .request("POST", `${API}/auth/register`, {
      email: `recette.${username}@cypress.local`,
      username,
      password: MOT_DE_PASSE,
    })
    .then(({ body }) => ({ id: body.player.id, username, token: body.token }));
}

/** Requête authentifiée ; le statut est vérifié par l'appelant. */
function appeler(
  compte: Compte,
  method: Cypress.HttpMethod,
  chemin: string,
  body?: Cypress.RequestBody,
) {
  return cy.request({
    method,
    url: `${API}${chemin}`,
    headers: { Authorization: `Bearer ${compte.token}` },
    body,
    failOnStatusCode: false,
  });
}

function visiter(compte: Compte, chemin: string) {
  cy.visit(chemin, {
    onBeforeLoad: (win) =>
      win.localStorage.setItem("stride_session_token", compte.token),
  });
}

function seSuivreMutuellement(a: Compte, b: Compte) {
  appeler(a, "PUT", `/friends/${b.id}`).its("status").should("eq", 204);
  appeler(b, "PUT", `/friends/${a.id}`).its("status").should("eq", 204);
}

/** Non-lus de groupe d'un compte, lus par l'API. */
function nonLusDeGroupe(compte: Compte) {
  return appeler(compte, "GET", "/messages/unread-count").then(
    ({ status, body }) => {
      expect(status).to.eq(200);
      return body.groupUnreadCount as number;
    },
  );
}

/** Messages de la discussion, tels que l'API les renvoie au compte. */
function messagesVusPar(compte: Compte) {
  return appeler(compte, "GET", `/group-chats/${groupeId}/messages`).then(
    ({ status, body }) => {
      expect(status).to.eq(200);
      return body.messages as MessageLu[];
    },
  );
}

/** Identifiants des membres que le compte voit dans le détail du groupe. */
function membresVusPar(compte: Compte) {
  return appeler(compte, "GET", `/group-chats/${groupeId}`).then(
    ({ status, body }) => {
      expect(status).to.eq(200);
      return (body.group.members as MembreLu[]).map(({ player }) => player.id);
    },
  );
}

function ecrire(compte: Compte, text: string) {
  appeler(compte, "POST", `/group-chats/${groupeId}/messages`, {
    clientMessageId: crypto.randomUUID(),
    text,
  })
    .its("status")
    .should("eq", 201);
}

function ouvrirLaDiscussion(compte: Compte) {
  visiter(compte, `/messages/groupes/${groupeId}`);
  pageAffichee()
    .find(`a[aria-label^="Infos du groupe ${NOM}"]`)
    .should("be.visible");
}

function ouvrirLesInfos(compte: Compte) {
  visiter(compte, `/messages/groupes/${groupeId}/infos`);
  pageAffichee().contains("h1", NOM).should("be.visible");
}

function lienDuMembre(compte: Compte) {
  return pageAffichee().find(
    `a[aria-label="Voir le profil de ${compte.username}"]`,
  );
}

/** Bulle de la discussion affichée qui contient ce texte (jamais une citation). */
function bulleDuGroupe(texte: string) {
  return historiqueDuGroupe()
    .contains("[data-message-side] .friend-chat-bubble", texte)
    .should("have.length", 1);
}

/** Action du menu d'un message, ouvert par un clic droit ou au clavier. */
function choisirDansLeMenu(action: string) {
  cy.get("ion-action-sheet:visible")
    .should("have.length", 1)
    .contains("button", action)
    .click();
  cy.get("ion-action-sheet:visible").should("not.exist");
}

/**
 * Signale que le compte écrit jusqu'à ce que la discussion affichée le montre : le flux
 * s'ouvre peu après la page, et un signal envoyé avant sa connexion est perdu.
 */
function ecrireJusquAAffichage(compte: Compte, essai = 0) {
  appeler(compte, "POST", `/group-chats/${groupeId}/typing`)
    .its("status")
    .should("eq", 204);
  cy.wait(1_000);
  pageAffichee().then((page) => {
    if (page.find(".friend-chat-typing").length > 0 || essai >= 8) return;
    ecrireJusquAAffichage(compte, essai + 1);
  });
}

/** Quitte le groupe par les infos, après la confirmation. */
function quitterParLInterface(compte: Compte) {
  ouvrirLesInfos(compte);
  boutonDeLaPage("Quitter le groupe").click();
  alerteOuverte()
    .should("contain.text", "Quitter le groupe ?")
    .contains("button", "Quitter")
    .click();
  cy.location("pathname").should("eq", "/messages");
  cy.location("search").should("eq", "?onglet=groupes");
}

describe("Recette des discussions de groupe : trois amis, puis un quatrième", () => {
  before(() => {
    inscrire("lea").then((compte) => {
      lea = compte;
    });
    inscrire("hugo").then((compte) => {
      hugo = compte;
    });
    inscrire("zoe").then((compte) => {
      zoe = compte;
    });
    inscrire("max").then((compte) => {
      max = compte;
    });
    // Lea est l'amie réciproque des trois autres ; Hugo et Zoe ne se suivent pas.
    cy.then(() => {
      seSuivreMutuellement(lea, hugo);
      seSuivreMutuellement(lea, zoe);
      seSuivreMutuellement(lea, max);
    });
  });

  beforeEach(() => {
    cy.viewport(390, 844);
  });

  it("Lea crée le groupe avec Hugo et Zoe par l’interface, puis écrit", () => {
    cy.intercept("POST", "**/api/group-chats").as("creation");

    visiter(lea, "/messages?onglet=groupes");
    ongletMessagerie("Groupes").should("have.attr", "aria-selected", "true");
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");
    pageAffichee().contains("a", "Créer un groupe").click();

    cy.location("pathname").should("eq", "/messages/groupes/nouveau");
    // Max est aussi son ami réciproque : il sera ajouté plus tard.
    caseDeLAmi(max.username).should("not.be.checked");
    caseDeLAmi(hugo.username).check();
    caseDeLAmi(zoe.username).check();
    // Le nom n'apparaît qu'à partir de deux amis choisis.
    champDeLaPage("Nom du groupe (facultatif)").type(NOM);
    boutonDeLaPage("Créer le groupe").click();

    cy.wait("@creation").then(({ request, response }) => {
      expect(response?.statusCode).to.eq(201);
      clientGroupId = request.body.clientGroupId;
      groupeId = response?.body.group.id;
      expect(groupeId).to.match(/^[0-9a-f-]{36}$/);
    });
    cy.location("pathname").should((chemin) =>
      expect(chemin).to.eq(`/messages/groupes/${groupeId}`),
    );
    evenementDuGroupe(/^Tu as créé le groupe «\sSortie du dimanche\s»$/).should(
      "be.visible",
    );
    pageAffichee()
      .find(`a[aria-label^="Infos du groupe ${NOM}"]`)
      .invoke("attr", "aria-label")
      .should("match", /3\smembres$/);

    envoyerMessage(RENDEZ_VOUS);
    bulleEnvoyee(RENDEZ_VOUS);

    nonLusDeGroupe(hugo).should("eq", 1);
    nonLusDeGroupe(zoe).should("eq", 1);
    nonLusDeGroupe(lea).should("eq", 0);
  });

  it("Hugo voit la pastille et l’onglet Groupes non lus, lit puis répond", () => {
    visiter(hugo, "/accueil");
    cy.get('[aria-label="Messages, 1 message non lu"]', RELEVE).should(
      "be.visible",
    );

    cy.intercept("PUT", `**/api/group-chats/${groupeId}/read-state`).as(
      "lecture",
    );
    visiter(hugo, "/messages?onglet=groupes");
    ongletMessagerie("Groupes", RELEVE).should(
      "have.attr",
      "aria-label",
      "Groupes, 1 message non lu",
    );
    ligneDuGroupe(NOM)
      .should("have.class", "message-thread-unread")
      .and("contain.text", `${lea.username}`)
      .click();

    cy.wait("@lecture").its("response.statusCode").should("eq", 204);
    evenementDuGroupe(`${lea.username} a créé le groupe`).should("be.visible");
    bulleRecue(lea.username, RENDEZ_VOUS);
    envoyerMessage(REPONSE);
    bulleEnvoyee(REPONSE);

    nonLusDeGroupe(hugo).should("eq", 0);
    nonLusDeGroupe(lea).should("eq", 1);
    nonLusDeGroupe(zoe).should("eq", 2);
  });

  it("Zoe répond à Lea depuis le menu, puis Lea modifie et supprime son message", () => {
    ecrire(lea, A_CORRIGER);

    // Clic droit : l'appui long d'Android émet le même événement.
    cy.intercept("POST", `**/api/group-chats/${groupeId}/messages`).as("envoi");
    ouvrirLaDiscussion(zoe);
    bulleDuGroupe(RENDEZ_VOUS).trigger("contextmenu");
    choisirDansLeMenu("Répondre");
    pageAffichee()
      .find(".friend-chat-compose-context")
      .should("contain.text", `Réponse à ${lea.username}`);
    envoyerMessage(REPONSE_DE_ZOE);
    cy.wait("@envoi").then(({ request, response }) => {
      expect(response?.statusCode).to.eq(201);
      const citation = response?.body.message.replyTo;
      expect(citation.id).to.eq(request.body.replyToId);
      expect(citation.state).to.eq("visible");
      expect(citation.text).to.eq(RENDEZ_VOUS);
      expect(citation.sender.id).to.eq(lea.id);
    });
    bulleDuGroupe(REPONSE_DE_ZOE)
      .closest("li")
      .find(".friend-chat-quote-text")
      .should("have.text", RENDEZ_VOUS);

    // Lea voit la citation, corrige son message au clavier, puis le supprime pour tous.
    cy.intercept("PATCH", `**/api/group-chats/${groupeId}/messages/*`).as(
      "modification",
    );
    cy.intercept("DELETE", `**/api/group-chats/${groupeId}/messages/*`).as(
      "suppression",
    );
    ouvrirLaDiscussion(lea);
    bulleDuGroupe(REPONSE_DE_ZOE)
      .closest("li")
      .find(".friend-chat-quote-text")
      .should("have.text", RENDEZ_VOUS);
    bulleDuGroupe(A_CORRIGER).focus().type("{enter}");
    choisirDansLeMenu("Modifier");
    pageAffichee()
      .find("textarea#friend-chat-draft")
      .should("have.value", A_CORRIGER)
      .clear()
      .type(`${CORRIGE}{enter}`);
    cy.wait("@modification").its("response.statusCode").should("eq", 200);
    bulleDuGroupe(CORRIGE)
      .closest("li")
      .find(".friend-chat-edited")
      .should("have.text", "Modifié");

    bulleDuGroupe(CORRIGE).trigger("contextmenu");
    choisirDansLeMenu("Supprimer pour tout le monde");
    alerteOuverte().contains("button", "Supprimer").click();
    cy.wait("@suppression").its("response.statusCode").should("eq", 204);
    // Comme sur Instagram, le message disparaît sans laisser de bulle à sa place.
    historiqueDuGroupe()
      .contains(".friend-chat-bubble", CORRIGE)
      .should("not.exist");
    historiqueDuGroupe().contains("Message supprimé").should("not.exist");

    // Hugo, par l'API : le message n'est plus renvoyé, la citation de Zoe reste lisible.
    messagesVusPar(hugo).then((messages) => {
      const textes = messages.map(({ text }) => text);
      expect(textes).not.to.include(A_CORRIGER);
      expect(textes).not.to.include(CORRIGE);
      expect(messages.filter(({ deleted }) => deleted)).to.have.length(0);
      const reponse = messages.find(({ text }) => text === REPONSE_DE_ZOE);
      expect(reponse?.replyTo?.state).to.eq("visible");
    });
  });

  it("Lea voit Zoe écrire, puis son message arriver par le flux temps réel", () => {
    ouvrirLaDiscussion(lea);

    // « En train d'écrire » n'arrive que par le flux : aucun relevé ne le rapporte.
    ecrireJusquAAffichage(zoe);
    pageAffichee()
      .find(".friend-chat-typing")
      .should("be.visible")
      .find(".friend-chat-typing-dot")
      .should("have.length", 3);
    pageAffichee()
      .find('.sq-visually-hidden[role="status"]')
      .should("contain.text", `${zoe.username} écrit…`);

    // Le message arrive avant le relevé de secours et retire l'indicateur.
    ecrire(zoe, EN_DIRECT);
    // Elle suit la réponse de Zoe de moins de 5 minutes : même bloc, sans pseudo en tête.
    historiqueDuGroupe()
      .contains(
        "[data-message-side] .friend-chat-bubble",
        EN_DIRECT,
        EN_TEMPS_REEL,
      )
      .should("be.visible")
      .closest("[data-message-side]")
      .should("have.attr", "data-message-side", "received");
    pageAffichee().find(".friend-chat-typing").should("not.exist");
  });

  it("Lea ajoute Max, qui ne lit la discussion qu’à partir de son arrivée", () => {
    ouvrirLesInfos(lea);
    boutonDeLaPage("Ajouter des amis").click();
    caseDeLAmi(hugo.username).should("be.checked").and("be.disabled");
    caseDeLAmi(zoe.username).should("be.checked").and("be.disabled");
    caseDeLAmi(max.username).check();
    boutonDeLaPage("Ajouter au groupe").click();
    pageAffichee()
      .find(".group-chat-add .group-chat-status")
      .invoke("text")
      .should("match", /^1\sami ajouté au groupe\.$/);
    lienDuMembre(max).should("be.visible");

    ouvrirLaDiscussion(max);
    evenementDuGroupe(`${lea.username} t’a fait rejoindre le groupe`).should(
      "be.visible",
    );
    historiqueDuGroupe().should("not.contain.text", RENDEZ_VOUS);
    historiqueDuGroupe().should("not.contain.text", REPONSE);
    pageAffichee()
      .find(".friend-chat-empty")
      .should("contain.text", "Écris un premier message au groupe.");

    messagesVusPar(max).then((messages) => {
      expect(messages).to.have.length(1);
      expect(messages[0].type).to.eq("member_added");
      expect(messages[0].target?.id).to.eq(max.id);
    });
    nonLusDeGroupe(max).should("eq", 0);
  });

  it("après un blocage entre Hugo et Zoe, chacun ne voit plus l’autre, Lea voit les deux", () => {
    ecrire(zoe, MESSAGE_DE_ZOE);
    ecrire(hugo, MESSAGE_DE_HUGO);
    appeler(hugo, "POST", `/players/${zoe.id}/block`)
      .its("status")
      .should("eq", 204);

    // Hugo : ni le message ni la place de Zoe ; le sien et ceux de Lea restent.
    ouvrirLaDiscussion(hugo);
    bulleRecue(lea.username, RENDEZ_VOUS);
    bulleEnvoyee(MESSAGE_DE_HUGO);
    historiqueDuGroupe().should("not.contain.text", MESSAGE_DE_ZOE);
    ouvrirLesInfos(hugo);
    lienDuMembre(lea).should("be.visible");
    lienDuMembre(max).should("be.visible");
    lienDuMembre(zoe).should("not.exist");
    pageAffichee()
      .find(".group-chat-identity-facts")
      .invoke("text")
      .should("match", /^3\smembres/);

    // Zoe, par l'API : ni les messages ni la place de Hugo.
    messagesVusPar(zoe).then((messages) => {
      const textes = messages.map(({ text }) => text);
      expect(textes).to.include(RENDEZ_VOUS);
      expect(textes).to.include(MESSAGE_DE_ZOE);
      expect(textes).not.to.include(REPONSE);
      expect(textes).not.to.include(MESSAGE_DE_HUGO);
      expect(messages.map(({ sender }) => sender.id)).not.to.include(hugo.id);
    });
    membresVusPar(zoe).then((membres) => {
      expect(membres).to.include.members([zoe.id, lea.id, max.id]);
      expect(membres).not.to.include(hugo.id);
    });

    // Lea, tierce : les deux restent visibles, messages et membres.
    ouvrirLaDiscussion(lea);
    bulleRecue(hugo.username, MESSAGE_DE_HUGO);
    bulleRecue(zoe.username, MESSAGE_DE_ZOE);
    ouvrirLesInfos(lea);
    lienDuMembre(hugo).should("be.visible");
    lienDuMembre(zoe).should("be.visible");
    lienDuMembre(max).should("be.visible");
  });

  it("Hugo quitte le groupe, puis le départ du dernier membre le supprime", () => {
    quitterParLInterface(hugo);
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");
    appeler(hugo, "GET", `/group-chats/${groupeId}`)
      .its("status")
      .should("eq", 404);

    ouvrirLaDiscussion(lea);
    evenementDuGroupe(`${hugo.username} a quitté le groupe`).should(
      "be.visible",
    );

    appeler(zoe, "DELETE", `/group-chats/${groupeId}/members/me`)
      .its("status")
      .should("eq", 204);
    appeler(max, "DELETE", `/group-chats/${groupeId}/members/me`)
      .its("status")
      .should("eq", 204);
    quitterParLInterface(lea);
    pageAffichee().contains("h1", "Aucun groupe").should("be.visible");

    // Groupe supprimé : la création d'origine, rejouée, n'est plus retrouvée et en crée un
    // nouveau. S'il existait encore, Lea partie, ce réessai répondrait 409.
    cy.then(() =>
      appeler(lea, "POST", "/group-chats", {
        clientGroupId,
        name: NOM,
        memberIds: [hugo.id, zoe.id],
      }),
    ).then(({ status, body }) => {
      expect(status).to.eq(201);
      expect(body.group.id).not.to.eq(groupeId);
    });
  });
});
