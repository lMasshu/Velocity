/*
 * Repères communs aux parcours des discussions de groupe : social.cy.ts (API simulée) et
 * recette-groupes.cy.ts (API réelle). Ionic garde montées les pages quittées : chaque repère
 * ne cherche que dans la page affichée.
 */

/** Page Ionic affichée ; les pages quittées restent dans le DOM, masquées. */
export function pageAffichee() {
  return cy.get("ion-router-outlet > .ion-page:not(.ion-page-hidden)");
}

/** Onglet Conversations ou Groupes de l'écran Messages. */
export function ongletMessagerie(
  nom: "Conversations" | "Groupes",
  options: Partial<Cypress.Timeoutable> = {},
) {
  return pageAffichee().find(
    `.messages-tabs [role="tab"]:contains("${nom}")`,
    options,
  );
}

/** Ouvre l'onglet Groupes de l'écran Messages affiché. */
export function ouvrirOngletGroupes() {
  ongletMessagerie("Groupes")
    .click()
    .should("have.attr", "aria-selected", "true");
}

/** Ligne d'un groupe dans l'onglet Groupes. */
export function ligneDuGroupe(
  nom: string,
  options: Partial<Cypress.Timeoutable> = {},
) {
  return pageAffichee()
    .find('[aria-label="Groupes"] a.message-thread', options)
    .filter(`:contains("${nom}")`, options)
    .should("have.length", 1);
}

/** Champ de la page affichée désigné par son libellé. */
export function champDeLaPage(libelle: string) {
  return pageAffichee()
    .contains("label", libelle)
    .invoke("attr", "for")
    .then((id) => {
      expect(id, `champ du libellé « ${libelle} »`).to.be.a("string");
      return cy.get(`[id="${id}"]`);
    });
}

/** Case d'un ami réciproque dans le choix de la création ou de l'ajout. */
export function caseDeLAmi(pseudo: string) {
  return pageAffichee()
    .contains("label.group-chat-option", pseudo)
    .find('input[type="checkbox"]');
}

/** Bouton de la page affichée, par son texte visible. */
export function boutonDeLaPage(texte: string) {
  return pageAffichee().contains("button", texte);
}

/** Saisit puis envoie un message avec Entrée. */
export function envoyerMessage(texte: string) {
  pageAffichee()
    .find("textarea#friend-chat-draft")
    .should("not.have.attr", "readonly");
  pageAffichee().find("textarea#friend-chat-draft").type(`${texte}{enter}`);
  pageAffichee().find("textarea#friend-chat-draft").should("have.value", "");
}

/** Historique de la discussion de groupe affichée. */
export function historiqueDuGroupe() {
  return pageAffichee().find('[aria-label="Messages du groupe"]');
}

/** Bulle reçue d'un membre, avec son auteur écrit en tête. */
export function bulleRecue(auteur: string, texte: string) {
  return historiqueDuGroupe()
    .find('[data-message-side="received"]')
    .filter(`:contains("${texte}")`)
    .should("have.length", 1)
    .within(() => {
      cy.contains(".friend-chat-author", auteur).should("exist");
    });
}

/** Bulle envoyée par le joueur connecté : « Toi » n'est lu que par les lecteurs d'écran. */
export function bulleEnvoyee(texte: string) {
  return historiqueDuGroupe()
    .find('[data-message-side="own"]')
    .filter(`:contains("${texte}")`)
    .should("have.length", 1)
    .within(() => {
      cy.contains(".sq-visually-hidden", "Toi").should("exist");
      cy.get(".friend-chat-author").should("not.exist");
    });
}

/** Événement centré de la discussion (création, ajout, départ, renommage). */
export function evenementDuGroupe(texte: string | RegExp) {
  return historiqueDuGroupe().contains(".friend-chat-event", texte);
}
