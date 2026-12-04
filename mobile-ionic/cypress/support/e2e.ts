// ***********************************************************
// This example support/e2e.ts is processed and
// loaded automatically before your test files.
//
// This is a great place to put global configuration and
// behavior that modifies Cypress.
//
// You can change the location of this file or turn off
// automatically serving support files with the
// 'supportFile' configuration option.
//
// You can read more here:
// https://on.cypress.io/configuration
// ***********************************************************

// Import commands.js using ES2015 syntax:
import "./commands";

beforeEach(() => {
  for (const url of [
    "https://fonts.googleapis.com/css2?*",
    "https://api.mapbox.com/mapbox-gl-js/**/mapbox-gl.css",
  ]) {
    cy.intercept("GET", url, {
      statusCode: 200,
      headers: { "content-type": "text/css" },
      body: "",
    });
  }

  // Les scénarios UI munis d'un jeton factice restent isolés de l'API locale.
  cy.intercept("**/api/**", (req) => {
    if (req.headers.authorization !== "Bearer fixture") return;

    const chemin = new URL(req.url).pathname;
    if (req.method === "GET" && chemin === "/api/notifications") {
      req.reply({ notifications: [], unreadCount: 0 });
    } else if (
      req.method === "GET" &&
      chemin === "/api/messages/unread-count"
    ) {
      req.reply({ unreadCount: 0 });
    } else {
      req.reply(501, { error: "Réponse de test non configurée." });
    }
  });
});

// Alternatively you can use CommonJS syntax:
// require('./commands')
