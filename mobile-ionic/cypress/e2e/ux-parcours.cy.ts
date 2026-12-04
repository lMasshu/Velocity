const ROUTE_ID = "8b7f6a2e-0000-4000-8000-000000000001";
const OTHER_ID = "8b7f6a2e-0000-4000-8000-000000000002";

const route = (id: string, distanceMeters: number, activityType = "run") => ({
  id,
  activityType,
  coordinates: [
    [4.832, 45.7578],
    [4.838, 45.7578],
    [4.838, 45.762],
    [4.832, 45.7578],
  ],
  distanceMeters,
  elevationGainMeters: 40,
  medianDurationSeconds: 1800,
  isLoop: true,
  playerCount: 4,
  completionCount: 9,
  difficulty: "easy",
  distanceFromOriginMeters: 600,
});

/** Position fixe place Bellecour (Lyon), accordée sans demande. */
function stubPosition(win: Cypress.AUTWindow) {
  const position = () =>
    ({
      coords: {
        latitude: 45.7578,
        longitude: 4.832,
        accuracy: 8,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    }) as unknown as GeolocationPosition;
  Object.defineProperty(win.navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) =>
        win.setTimeout(() => success(position()), 20),
      watchPosition: (success: PositionCallback) => {
        win.setTimeout(() => success(position()), 20);
        return 1;
      },
      clearWatch: () => undefined,
    },
  });

  // Le profil Chrome est commun à toutes les specs d'un même passage : un refus
  // de géolocalisation laissé par l'une d'elles ferait lire « denied » à la page.
  const query = win.navigator.permissions.query.bind(win.navigator.permissions);
  Object.defineProperty(win.navigator, "permissions", {
    configurable: true,
    value: {
      query: (descriptor: PermissionDescriptor) =>
        descriptor.name === "geolocation"
          ? Promise.resolve({ state: "granted" })
          : query(descriptor),
    },
  });
}

function visitParcours(
  path: string,
  setup: (win: Cypress.AUTWindow) => void = () => undefined,
) {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem("stride_session_token", "fixture");
      stubPosition(win);
      setup(win);
    },
  });
}

describe("Bibliothèque vers fiche de parcours", () => {
  beforeEach(() => {
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/routes?*", (req) => {
      const sport = new URL(req.url).searchParams.get("sport");
      req.reply({
        routes:
          sport === "bike"
            ? [route(OTHER_ID, 24_000, "bike")]
            : [route(ROUTE_ID, 5200), route(OTHER_ID, 24_000, "bike")],
      });
    }).as("routes");
    cy.intercept("GET", `**/api/routes/${ROUTE_ID}`, route(ROUTE_ID, 5200));
    cy.intercept("GET", `**/api/routes/${OTHER_ID}`, route(OTHER_ID, 24_000, "bike"));
    cy.intercept("GET", "**/api/routes/inconnu", {
      statusCode: 404,
      body: { error: "Parcours introuvable." },
    });
  });

  it("ne remplace pas une navigation effectuée pendant la transition", () => {
    let delayedUpdate: (() => unknown) | undefined;
    visitParcours("/parcours", (win) => {
      Object.defineProperty(win.document, "startViewTransition", {
        value: (update: () => unknown) => {
          delayedUpdate = update;
          return { ready: Promise.resolve(), finished: new Promise(() => {}) };
        },
      });
    });
    cy.contains("a.sq-parcours-card", "Boucle de 5,2 km").click();
    cy.contains("ion-tab-button", "Accueil").click();
    cy.location("pathname").should("eq", "/accueil");
    cy.then(() => {
      delayedUpdate?.();
    });
    cy.location("pathname").should("eq", "/accueil");
  });

  it("ouvre le parcours choisi et conserve les filtres au retour", () => {
    let animationReady: Promise<boolean> | undefined;
    cy.viewport(390, 844);
    visitParcours("/parcours?sport=bike&rayon=25", (win) => {
      const start = win.document.startViewTransition.bind(win.document);
      win.document.startViewTransition = (callback) => {
        const transition = start(callback);
        animationReady = transition.ready.then(
          () => true,
          () => false,
        );
        return transition;
      };
    });
    cy.wait("@routes")
      .its("request.url")
      .should("include", "radiusKm=25")
      .and("include", "sport=bike");
    cy.contains("a.sq-parcours-card", "Boucle de 24 km").click();
    cy.location("pathname").should("eq", `/parcours/${OTHER_ID}`);
    cy.get(".sq-route-detail h1").should("have.text", "Boucle de 24 km");
    cy.then(() => animationReady).should("eq", true);
    cy.contains("a", "Retour aux parcours").click();
    cy.location("search").should("include", "rayon=25");
    cy.get(".ion-page:not(.ion-page-hidden) .sq-parcours-card").should(
      "have.length",
      1,
    );
  });

  it("fonctionne sans View Transitions et sur lien direct inconnu", () => {
    visitParcours("/parcours", (win) => {
      Object.defineProperty(win.document, "startViewTransition", {
        value: undefined,
      });
    });
    cy.contains("a.sq-parcours-card", "Boucle de 5,2 km").click();
    cy.get(".sq-route-detail h1").should("have.text", "Boucle de 5,2 km");
    visitParcours("/parcours/inconnu");
    cy.contains("Parcours introuvable").should("be.visible");
  });

  it("lance une sortie qui affiche le parcours à suivre sur la carte", () => {
    visitParcours(`/parcours/${ROUTE_ID}`);
    cy.contains("button", "Lancer l’activité sur ce parcours").click();
    cy.location("pathname").should("eq", "/enregistrer");
    cy.contains('[role="status"]', "Parcours suivi")
      .should("be.visible")
      .and("contain", "Boucle de 5,2 km");
    cy.contains("button", "Pause").should("be.visible");
  });
});
