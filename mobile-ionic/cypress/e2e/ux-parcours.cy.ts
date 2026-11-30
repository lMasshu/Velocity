describe("Carte vers fiche de parcours", () => {
  it("ne remplace pas une navigation effectuée pendant la transition", () => {
    let delayedUpdate: (() => unknown) | undefined;
    cy.visit("/parcours", { onBeforeLoad(win) {
      win.localStorage.setItem("stride_session_token", "fixture");
      Object.defineProperty(win.document, "startViewTransition", { value: (update: () => unknown) => {
        delayedUpdate = update;
        return { ready: Promise.resolve(), finished: new Promise(() => {}) };
      } });
    } });
    cy.intercept("GET", "**/api/coach/messages", { messages: [] });
    cy.contains("a.sq-parcours-card", "Le long des quais").click();
    cy.contains("ion-tab-button", "Accueil").click();
    cy.location("pathname").should("eq", "/accueil");
    cy.then(() => { delayedUpdate?.(); });
    cy.location("pathname").should("eq", "/accueil");
  });
  beforeEach(() => {
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
  });
  it("ouvre le parcours choisi et conserve les filtres au retour", () => {
    let animationReady: Promise<boolean> | undefined;
    cy.viewport(390, 844);
    cy.visit("/parcours?sport=course&q=quais", { onBeforeLoad(win) {
      win.localStorage.setItem("stride_session_token", "fixture");
      const start = win.document.startViewTransition.bind(win.document);
      win.document.startViewTransition = callback => {
        const transition = start(callback);
        animationReady = transition.ready.then(() => true, () => false);
        return transition;
      };
    } });
    cy.contains("a.sq-parcours-card", "Le long des quais").click();
    cy.location("pathname").should("eq", "/parcours/r2");
    cy.get(".sq-route-detail h1").should("have.text", "Le long des quais");
    cy.then(() => animationReady).should("eq", true);
    cy.contains("Aperçu de démonstration").should("be.visible");
    cy.contains("a", "Retour aux parcours").click();
    cy.location("search").should("include", "q=quais");
    cy.get(".ion-page:not(.ion-page-hidden) .sq-parcours-card").should("have.length", 1);
  });
  it("fonctionne sans View Transitions et sur lien direct inconnu", () => {
    cy.visit("/parcours", { onBeforeLoad(win) {
      win.localStorage.setItem("stride_session_token", "fixture");
      Object.defineProperty(win.document, "startViewTransition", { value: undefined });
    } });
    cy.contains("a.sq-parcours-card", "Boucle du parc").click();
    cy.get(".sq-route-detail h1").should("have.text", "Boucle du parc");
    cy.visit("/parcours/inconnu");
    cy.contains("Parcours introuvable").should("be.visible");
  });
});
