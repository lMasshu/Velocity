import { stubPosition } from "../support/stubPosition";

const ROUTE_ID = "8b7f6a2e-0000-4000-8000-000000000001";
const OTHER_ID = "8b7f6a2e-0000-4000-8000-000000000002";

const route = (id: string, distanceMeters: number, activityType = "run") => ({
  id,
  activityType,
  name: null,
  source: "community",
  // Réponse de l'API depuis #120 : morceaux visibles, et plus long morceau pour les
  // versions antérieures de l'application.
  trace: [
    [
      [4.834, 45.7578],
      [4.838, 45.7578],
      [4.838, 45.762],
    ],
    [
      [4.837, 45.7612],
      [4.8345, 45.7595],
    ],
  ],
  coordinates: [
    [4.834, 45.7578],
    [4.838, 45.7578],
    [4.838, 45.762],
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
    cy.intercept(
      "GET",
      `**/api/routes/${OTHER_ID}`,
      route(OTHER_ID, 24_000, "bike"),
    );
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
    // Parcours communautaire : bouts visibles du tracé et zones masquées expliquées.
    cy.contains("dt", "Début du tracé").should("be.visible");
    cy.contains("dt", "Fin du tracé").should("be.visible");
    cy.contains("restent masqués pour protéger son domicile").should(
      "be.visible",
    );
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

  it("publie une de mes sorties dans la bibliothèque, puis la retire depuis sa fiche (#203)", () => {
    cy.viewport(390, 844);
    const sortie = "8aff8c77-f9cc-4551-b10a-87f2b3cf1bb1";
    const sortieApi = `**/api/activities/${sortie}`;
    const PUBLISHED_ID = "8b7f6a2e-0000-4000-8000-000000000003";
    let publication: object = { state: "available" };

    cy.fixture<{ coordinates: [number, number][] }>(
      "owner-activity-detail.json",
    ).then((activity) => {
      cy.intercept("GET", sortieApi, (req) =>
        req.reply({ ...activity, libraryPublication: publication }),
      );
      // Partie publiée : le tracé sans ses bouts, masqués autour du départ et de l'arrivée,
      // ou le tracé entier avec « Aucun » (#210, #213).
      cy.intercept("GET", `${sortieApi}/route-preview?maskMeters=*`, (req) =>
        req.reply({
          trace:
            req.query.maskMeters === "0"
              ? [activity.coordinates]
              : [activity.coordinates.slice(10, 45)],
        }),
      ).as("apercu");
    });
    cy.intercept("GET", `${sortieApi}/strava-export`, {
      statusCode: 422,
      body: { error: "Tracé indisponible" },
    });
    cy.intercept("POST", "**/api/routes", (req) => {
      publication = {
        state: "published",
        routeId: PUBLISHED_ID,
        name: "Boucle du jardin",
        shown: true,
      };
      req.reply({ statusCode: 201, body: { id: PUBLISHED_ID } });
    }).as("publication");
    cy.intercept("GET", `**/api/routes/${PUBLISHED_ID}`, {
      ...route(PUBLISHED_ID, 1279),
      name: "Boucle du jardin",
      source: "published",
      playerCount: 0,
      completionCount: 0,
      mine: true,
    });
    cy.intercept("DELETE", `**/api/routes/${PUBLISHED_ID}`, (req) => {
      publication = { state: "available" };
      req.reply({ statusCode: 204 });
    }).as("retrait");

    visitParcours(`/activites/${sortie}`);
    cy.contains("h1", "Course à pied").should("be.visible");
    cy.get('ion-button[aria-label="Options de la sortie"]').click();
    cy.contains(
      "ion-action-sheet button",
      "Publier dans la bibliothèque",
    ).click();

    // L'aperçu montre ce que verront les autres joueurs, avant tout envoi, masqué avec la
    // distance de la carte : seul « Aucun » s'y ajoute (#213).
    cy.wait("@apercu").its("request.query.maskMeters").should("eq", "200");
    cy.contains("ion-modal label", "200 m").find("input").should("be.checked");
    cy.get('ion-modal input[type="radio"]').should("have.length", 2);
    cy.get('ion-modal svg[aria-label^="Aperçu du parcours publié"]').should(
      "be.visible",
    );
    cy.contains("ion-modal button", "Publier le parcours").should(
      "be.disabled",
    );
    // Défilement au centre : en haut, le champ passerait sous l'en-tête de la fenêtre.
    cy.get(".sq-publish-route-input").type("Boucle du jardin", {
      scrollBehavior: "center",
    });
    // Changer de choix relit l'aperçu avant de laisser publier.
    cy.contains("ion-modal label", "Aucun").click();
    cy.wait("@apercu").its("request.query.maskMeters").should("eq", "0");
    cy.contains("ion-modal", "publié en entier").should("be.visible");
    cy.contains("ion-modal label", "200 m").click();
    cy.wait("@apercu").its("request.query.maskMeters").should("eq", "200");
    cy.contains("ion-modal button", "Publier le parcours").click();
    cy.wait("@publication").its("request.body").should("deep.equal", {
      activityId: sortie,
      name: "Boucle du jardin",
      maskMeters: 200,
    });
    cy.contains("Parcours publié dans la bibliothèque.").should("be.visible");

    // Le détail se relit : le menu ouvre désormais le parcours publié.
    cy.get('ion-button[aria-label="Options de la sortie"]').click();
    cy.contains("ion-action-sheet button", "Voir le parcours publié").click();
    cy.location("pathname").should("eq", `/parcours/${PUBLISHED_ID}`);
    cy.get(".sq-route-detail h1").should("have.text", "Boucle du jardin");
    cy.contains(".sq-route-detail", "Partagé par toi").should("be.visible");

    cy.contains("button", "Retirer de la bibliothèque").click();
    cy.contains("ion-alert:not(.overlay-hidden) button", "Retirer").click();
    cy.wait("@retrait");
    cy.location("pathname").should("eq", "/parcours");
    cy.contains("Parcours retiré de la bibliothèque.").should("be.visible");
  });
});
