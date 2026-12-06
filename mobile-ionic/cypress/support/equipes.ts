/*
 * Repères communs aux parcours des équipes et des duels (#150) : equipes.cy.ts (API simulée)
 * et recette-equipes.cy.ts (API réelle).
 */

/**
 * Réglage des deux suites. Par défaut, Cypress amène l'élément à cliquer en haut de la zone
 * qui défile, sous l'en-tête et la barre collante des onglets de la page Amis, qui le
 * recouvrent : le centrer garde chaque action fidèle à ce que voit le joueur.
 */
export const REGLAGE_DES_SUITES: Cypress.SuiteConfigOverrides = {
  scrollBehavior: "center",
};

/** Panneau de l'onglet Équipes de la page Amis. */
export function ongletEquipes() {
  return cy.get("#friends-panel-teams");
}

export function ouvrirSectionEquipe(nom: "Classement" | "Duels" | "Membres") {
  return ongletEquipes()
    .contains('[role="tab"]', nom)
    .click()
    .should("have.attr", "aria-selected", "true");
}

/** Champ désigné par son libellé, comme le trouve un lecteur d'écran. */
export function champ(libelle: string) {
  return cy
    .contains("label", libelle)
    .invoke("attr", "for")
    .then((id) => {
      expect(id, `champ du libellé « ${libelle} »`).to.be.a("string");
      return cy.get(`[id="${id}"]`);
    });
}

/** Alerte Ionic ouverte : les alertes fermées restent dans le DOM, masquées. */
export function alerteOuverte() {
  return cy.get("ion-alert:visible").should("have.length", 1);
}

/** Menu d'actions Ionic ouvert, celui de la gestion d'un membre. */
export function menuOuvert() {
  return cy.get("ion-action-sheet:visible").should("have.length", 1);
}

/**
 * Bouton d'action du détail d'un duel. L'alerte du détail, fermée mais présente dans le DOM,
 * a un bouton du même nom que certaines actions (« Annuler le duel »).
 */
export function actionDuDuel(libelle: string) {
  return cy.contains(".sq-duel-detail .sq-duel-block button", libelle);
}
