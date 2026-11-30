describe("Accès à Stride Quest", () => {
  it("propose la connexion sans session", () => {
    cy.visit("/");
    cy.contains('[role="tab"]', "Connexion").should("have.attr", "aria-selected", "true");
    cy.get("form [name=email]").should("be.visible");
  });
});
