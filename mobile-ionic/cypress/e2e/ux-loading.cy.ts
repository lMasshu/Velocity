describe("Géométrie des chargements", () => {
  beforeEach(() => { cy.intercept("GET", "**/api/quests/today", { quest: null }); });
  for (const width of [320, 390]) {
    for (const enabled of [false, true]) {
      it(`conserve les repères à ${width}px, coach activé=${enabled}`, () => {
        cy.viewport(width, 844);
        cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
        cy.intercept("GET", "**/api/strava/connection", {
          delay: 1100,
          statusCode: width === 320 && !enabled ? 503 : 200,
          body: { available: enabled, athleteId: width === 390 && enabled ? "123" : null },
        }).as("strava");
        cy.intercept("GET", "**/api/coach/settings", { delay: 1800, body: { coachEnabled: enabled, coachGoalText: null, coachRaceDate: null } }).as("preferences");
        cy.visit("/parametres", { onBeforeLoad: win => win.localStorage.setItem("stride_session_token", "fixture") });
        cy.document().then(doc => doc.fonts.ready);
        cy.get(".coach-settings-card").should("have.attr", "aria-busy", "true");
        cy.get("#palette-heading").then($heading => {
          const before = $heading[0].getBoundingClientRect().top;
          cy.wait("@strava");
          cy.wait("@preferences");
          cy.get(".coach-settings-card").should("have.attr", "aria-busy", "false");
          cy.get("#palette-heading").then($after => {
            expect(Math.abs($after[0].getBoundingClientRect().top - before)).to.be.at.most(4);
          });
        });
        cy.get('[aria-label="Objectif sportif"]').should("not.exist");
        if (enabled) {
          cy.contains("button", "Objectifs sportifs").click({ scrollBehavior: "center" });
          cy.get('[aria-label="Objectif sportif"]').should("be.visible");
        }
      });
    }
  }
  it("permet de réessayer après une erreur", () => {
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/coach/settings", { statusCode: 503, body: { message: "Indisponible" } });
    cy.visit("/parametres", { onBeforeLoad: win => win.localStorage.setItem("stride_session_token", "fixture") });
    cy.get(".coach-error-banner").should("be.visible");
    cy.intercept("GET", "**/api/coach/settings", { coachEnabled: false, coachGoalText: null, coachRaceDate: null });
    cy.contains("button", "Réessayer").click({ scrollBehavior: "center" });
    cy.get(".coach-error-banner").should("not.exist");
  });
});
