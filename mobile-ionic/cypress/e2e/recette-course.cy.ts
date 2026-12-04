/**
 * Recette « Enregistrer et sauvegarder une course » (checklist alpha, point 2),
 * de bout en bout contre la VRAIE API locale et sa base PostgreSQL.
 * Le GPS du navigateur est simulé : une course rectiligne à environ 11,5 km/h dans Amiens.
 *
 * Prérequis : API sur http://localhost:3000 (npm run api:dev) et front sur le port 5173.
 * Lancement : npx cypress run --browser chrome --spec cypress/e2e/recette-course.cy.ts
 *             --config baseUrl=http://127.0.0.1:5173
 * Avec une API de recette sur un autre port, régler VITE_API_BASE_URL côté front
 * et passer la même URL à Cypress avec --expose apiRecette=http://127.0.0.1:3419.
 * Les comptes créés portent l'e-mail « recette.*@cypress.local ».
 */

const apiRecette: unknown = Cypress.expose("apiRecette");
const API =
  typeof apiRecette === "string" ? apiRecette : Cypress.expose("apiUrl");
const PASSWORD = "Recette-Course-2026!";
const SPEED_MS = 3.2;
const START = { lat: 49.8941, lng: 2.2958 };

interface Session {
  token: string;
  playerId: string;
}

interface ApiActivity {
  id: string;
  activityType: string;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: [number, number][];
  privacyRadiusMeters: number;
}

function createAccount(): Cypress.Chainable<Session> {
  const id = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  return cy
    .request("POST", `${API}/api/auth/register`, {
      email: `recette.${id}@cypress.local`,
      password: PASSWORD,
      username: `recette_${id}`,
    })
    .then(({ body }) => ({ token: body.token, playerId: body.player.id }));
}

/** GPS simulé : position calculée à partir du temps écoulé, émise chaque seconde. */
function installFakeGps(
  win: Cypress.AUTWindow,
  permission: "granted" | "denied",
) {
  const t0 = Date.now();
  const timers = new Map<number, number>();
  let nextId = 1;
  const position = (): GeolocationPosition => {
    const metres = (SPEED_MS * (Date.now() - t0)) / 1000;
    const coords = {
      latitude: START.lat + metres / 111_320,
      longitude: START.lng,
      accuracy: 5,
      altitude: 30,
      altitudeAccuracy: 5,
      heading: 0,
      speed: SPEED_MS,
    };
    return { coords, timestamp: Date.now() } as unknown as GeolocationPosition;
  };
  const denied = {
    code: 1,
    message: "User denied Geolocation",
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  } as GeolocationPositionError;

  const geolocation: Geolocation = {
    getCurrentPosition(success, error) {
      win.setTimeout(
        () => (permission === "denied" ? error?.(denied) : success(position())),
        50,
      );
    },
    watchPosition(success, error) {
      const id = nextId++;
      if (permission === "denied") {
        win.setTimeout(() => error?.(denied), 50);
      } else {
        success(position());
        timers.set(
          id,
          win.setInterval(() => success(position()), 1000),
        );
      }
      return id;
    },
    clearWatch(id) {
      win.clearInterval(timers.get(id));
      timers.delete(id);
    },
  };
  Object.defineProperty(win.navigator, "geolocation", {
    value: geolocation,
    configurable: true,
  });

  const query = win.navigator.permissions?.query.bind(
    win.navigator.permissions,
  );
  Object.defineProperty(win.navigator, "permissions", {
    configurable: true,
    value: {
      query: (descriptor: PermissionDescriptor) =>
        descriptor.name === "geolocation"
          ? Promise.resolve({
              state: permission,
              onchange: null,
              addEventListener() {},
              removeEventListener() {},
            })
          : query?.(descriptor),
    },
  });
}

function visitAs(
  session: Session,
  path: string,
  permission: "granted" | "denied" = "granted",
) {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem("stride_session_token", session.token);
      installFakeGps(win, permission);
    },
  });
}

/**
 * Libellé de l’objectif de distance du jour, lu depuis l’API : la difficulté
 * tourne chaque jour UTC et fait varier la distance demandée.
 */
function expectedDistanceQuestLabel(
  session: Session,
): Cypress.Chainable<string> {
  return cy
    .request({
      url: `${API}/api/quests/offers`,
      qs: { sport: "run" },
      headers: { Authorization: `Bearer ${session.token}` },
    })
    .then(({ body }) => {
      const offers = body.offers as { type: string; targetMeters: number }[];
      const offer = offers.find((candidate) => candidate.type === "distance");
      if (!offer) throw new Error("Offre de quête de distance absente");
      const km = (offer.targetMeters / 1000).toLocaleString("fr-FR");
      return `${km} km à parcourir`;
    });
}

function myActivities(session: Session): Cypress.Chainable<ApiActivity[]> {
  return cy
    .request({
      url: `${API}/api/activities/me`,
      headers: { Authorization: `Bearer ${session.token}` },
    })
    .then(({ body }) => body.activities as ApiActivity[]);
}

/** Attend que l'API ait exactement `count` activités pour ce compte. */
function expectApiActivities(
  session: Session,
  count: number,
  tries = 20,
): Cypress.Chainable<ApiActivity[]> {
  return myActivities(session).then((list) => {
    if (list.length === count || tries <= 1) {
      expect(list, "activités en base").to.have.length(count);
      return cy.wrap(list);
    }
    cy.wait(1000);
    return expectApiActivities(session, count, tries - 1);
  });
}

/** Démarre, met en pause, reprend, termine et enregistre une sortie du sport choisi. */
function recordRun(runSeconds: number, sport = "Course") {
  // Le GPS simulé place le joueur avant le départ.
  cy.get(".map-workout-live-hud").should("be.visible");
  cy.contains(".map-workout-live-hud [role=radio]", sport).click();
  cy.contains(".map-workout-live-hud [role=radio]", sport).should(
    "have.attr",
    "aria-checked",
    "true",
  );
  cy.contains(".map-workout-live-hud button", /^Démarrer$/, { timeout: 30_000 })
    .should("be.enabled")
    .click();
  finishRun(runSeconds);
}

function finishRun(runSeconds: number) {
  cy.get(".mapboxgl-marker").should("be.visible");
  cy.contains(
    ".live-metric-item:visible, .sq-workout-stat-card:visible",
    "Distance",
  )
    .find(".live-metric-val, .sq-workout-stat-val")
    .should("not.contain.text", "0,00");
  cy.wait((runSeconds / 2) * 1000);
  cy.contains("button:visible", /^Pause$/).click();
  // En pause, le bouton propose de reprendre ; les positions reçues ne comptent pas.
  cy.contains("button:visible", /^Reprendre$/).should("exist");
  cy.wait(3000);
  cy.contains("button:visible", /^Reprendre$/).click();
  cy.wait((runSeconds / 2) * 1000);
  cy.contains("button:visible", /^Terminer$/).click();
  cy.contains("ion-alert", "Terminer la sortie ?").should("be.visible");
  cy.contains("ion-alert button", "Enregistrer l'activité").click();
  // Après l'enregistrement, l'appli ouvre l'historique du profil.
  cy.location("pathname", { timeout: 15_000 }).should("eq", "/profil");
  cy.contains("[role=tab]", /Activités/).should(
    "have.attr",
    "aria-selected",
    "true",
  );
}

function openHistory(session: Session) {
  visitAs(session, "/profil");
  cy.contains("[role=tab]", /Activités/, { timeout: 20_000 }).click();
}

/** Bouton radio du masquage du départ et de l'arrivée, par son libellé (« 500 m »). */
function privacyRadiusOption(
  label: string,
  options: Partial<Cypress.Timeoutable> = {},
) {
  return cy
    .contains("fieldset", "Masquer le départ et l'arrivée", options)
    .contains("label", label)
    .find("input[type=radio]");
}

describe("Recette alpha — enregistrer et sauvegarder une course (API réelle)", () => {
  beforeEach(() => {
    cy.viewport(390, 844);
  });

  it("retrouve une quête après relance et peut en lancer une autre après abandon", () => {
    createAccount().then((session) => {
      visitAs(session, "/defis");
      const launch = () =>
        cy
          .get('button[aria-label="Lancer la quête : Défi de distance"]', {
            timeout: 20_000,
          })
          .should("be.enabled")
          .should(($button) => {
            expect($button.closest("article").text()).not.to.contain(
              "En attente d’une position GPS précise",
            );
          })
          .click({ scrollBehavior: "center" });
      expectedDistanceQuestLabel(session).then((label) => {
        cy.contains(".sq-defis-quest-meta", label).should("be.visible");
      });
      launch();
      cy.location("pathname", { timeout: 20_000 }).should("eq", "/enregistrer");

      visitAs(session, "/defis");
      cy.contains("button", "Reprendre la quête").click({
        scrollBehavior: "center",
      });
      cy.location("pathname", { timeout: 20_000 }).should("eq", "/enregistrer");

      visitAs(session, "/defis");
      cy.contains("button", "Abandonner la tentative").click({
        scrollBehavior: "center",
      });
      cy.contains("ion-alert button", /^Abandonner$/).click();
      launch();
      cy.location("pathname", { timeout: 20_000 }).should("eq", "/enregistrer");
    });
  });

  it("affiche une réussite confirmée par l’API après relance et conserve le quota", () => {
    createAccount().then((session) => {
      const headers = { Authorization: `Bearer ${session.token}` };
      const url = `${API}/api/quests/today`;
      const body = {
        goal: { type: "poi", checkpoints: [[2, 49]] },
        seconds: 300,
      };
      cy.request({ method: "POST", url, headers, body }).then(
        ({ body: result }) => {
          const { id, startedAt } = result.quest;
          cy.request({
            method: "PUT",
            url,
            headers,
            body: {
              id,
              status: "completed",
              fixes: [
                { coords: [2, 49], accuracy: 5, timestamp: startedAt + 1 },
              ],
            },
          })
            .its("status")
            .should("eq", 200);
        },
      );
      visitAs(session, "/defis");
      cy.contains("Tu as réussi ta quête du jour.").should("be.visible");
      cy.reload();
      cy.contains("Tu as réussi ta quête du jour.").should("be.visible");
      cy.request({
        method: "POST",
        url,
        headers,
        body,
        failOnStatusCode: false,
      })
        .its("status")
        .should("eq", 409);
    });
  });

  it("GPS → pause / reprise → sauvegarde → une seule activité avec tracé, même après relance", () => {
    createAccount().then((session) => {
      visitAs(session, "/accueil");
      cy.get('ion-tab-button[tab="enregistrer"]').click();
      cy.location("pathname").should("eq", "/enregistrer/sport");
      cy.contains("[role=radio]:visible", /^Course$/).click();
      cy.contains("button:visible", "Lancer l'activité").click();
      cy.location("pathname").should("eq", "/enregistrer");
      cy.get(".mapboxgl-canvas").should("be.visible");
      finishRun(16);
      cy.contains(".sq-toast", "Sortie enregistrée", {
        timeout: 15_000,
      }).should("be.visible");
      cy.get(".sq-profile-activity-card").should("have.length", 1);

      expectApiActivities(session, 1).then(([activity]) => {
        expect(activity.activityType, "sport").to.equal("run");
        expect(
          activity.coordinates.length,
          "points du tracé",
        ).to.be.greaterThan(5);
        // ~16 s de course active à 3,2 m/s : environ 50 m ; la pause n'est pas comptée.
        expect(activity.distanceMeters, "distance (m)").to.be.within(20, 120);
        expect(activity.durationSeconds, "durée active (s)").to.be.within(
          10,
          30,
        );
      });

      openHistory(session);
      cy.get(".sq-profile-activity-card").should("have.length", 1);
      cy.get(
        ".sq-profile-activity-card [role=img][aria-label^='Tracé de la sortie']",
      ).should("be.visible");
      cy.contains("En attente de synchronisation").should("not.exist");

      cy.get(".sq-profile-activity-card h3").click({
        scrollBehavior: "center",
      });
      cy.contains("h1", "Course à pied").should("be.visible");
      cy.get('svg[aria-label="Tracé de la sortie"]').should("exist");
      cy.contains("h2", "Passages par kilomètre").should("exist");
      cy.contains("dt", "Altitude maximale")
        .next("dd")
        .should("have.text", "30 m");
      cy.contains("dt", "Temps en pause")
        .next("dd")
        .should("not.have.text", "0 min 00 s");

      // Masquage du départ et de l'arrivée pour les amis : l'API garde le rayon choisi.
      cy.contains("figcaption", "masqué pour tes amis (200 m autour").should(
        "be.visible",
      );
      privacyRadiusOption("200 m").should("be.checked");
      privacyRadiusOption("500 m").check({ scrollBehavior: "center" });
      cy.contains("[role=status]", "Réglage enregistré.").should("be.visible");
      cy.reload();
      privacyRadiusOption("500 m", { timeout: 20_000 }).should("be.checked");
      cy.contains("figcaption", "masqué pour tes amis (500 m autour").should(
        "be.visible",
      );
      expectApiActivities(session, 1).then(([activity]) => {
        expect(activity.privacyRadiusMeters, "rayon de masquage (m)").to.equal(
          500,
        );
      });

      cy.get('button[aria-label="Retour aux activités du profil"]').click();
      cy.location("pathname").should("eq", "/profil");

      cy.reload();
      cy.contains("[role=tab]", /Activités/, { timeout: 20_000 }).click();
      cy.get(".sq-profile-activity-card").should("have.length", 1);
      expectApiActivities(session, 1);
    });
  });

  it("coupure réseau à l'envoi : course conservée, visible en attente, puis synchronisée une seule fois", () => {
    createAccount().then((session) => {
      cy.intercept("POST", "**/api/activities", { forceNetworkError: true }).as(
        "envoiCoupe",
      );
      visitAs(session, "/enregistrer");
      recordRun(8);
      cy.contains(".sq-toast", "Sortie enregistrée.", {
        timeout: 15_000,
      }).should("be.visible");
      cy.wait("@envoiCoupe");
      expectApiActivities(session, 0);
      cy.contains(
        ".sq-profile-activity-card",
        "En attente de synchronisation",
      ).should("be.visible");

      // Relance de l'appli toujours hors réseau : la course est toujours là, en attente.
      openHistory(session);
      cy.get(".sq-profile-activity-card").should("have.length", 1);
      cy.contains(
        ".sq-profile-activity-card",
        "En attente de synchronisation",
      ).should("be.visible");

      // Retour du réseau : le prochain démarrage de l'appli renvoie la course.
      cy.get(".sq-profile-activity-card h3").click({
        scrollBehavior: "center",
      });
      cy.contains("main [role=status]", "En attente de synchronisation").should(
        "be.visible",
      );
      cy.get('svg[aria-label="Tracé de la sortie"]').should("exist");
      // Les amis ne voient pas une sortie en attente : son masquage se règle après l'envoi.
      cy.contains("Disponible une fois la sortie synchronisée.")
        .scrollIntoView()
        .should("be.visible");
      privacyRadiusOption("500 m").should("be.disabled");
      cy.get('button[aria-label="Retour aux activités du profil"]').click();
      cy.location("pathname").should("eq", "/profil");
      cy.intercept("POST", "**/api/activities", (req) => req.continue()).as(
        "envoiRetabli",
      );
      cy.reload();
      cy.wait("@envoiRetabli");
      expectApiActivities(session, 1);
      cy.contains("[role=tab]", /Activités/, { timeout: 20_000 }).click();
      cy.get(".sq-profile-activity-card").should("have.length", 1);

      // Réessais supplémentaires (relances) : jamais de doublon.
      cy.reload();
      cy.reload();
      cy.wait(2000);
      expectApiActivities(session, 1);
    });
  });

  it("GPS refusé : le joueur est prévenu et ne peut pas lancer une course vide", () => {
    createAccount().then((session) => {
      visitAs(session, "/enregistrer", "denied");
      cy.contains("[role=alert]", "Localisation refusée", {
        timeout: 20_000,
      }).should("be.visible");
      cy.contains("[role=alert] button", "Réessayer").should("be.visible");
      cy.contains(".map-workout-live-hud button", /^Démarrer$/).should(
        "be.disabled",
      );
    });
  });

  it("vélo choisi avant le départ : vitesse en km/h et sortie enregistrée comme vélo", () => {
    createAccount().then((session) => {
      visitAs(session, "/enregistrer");
      cy.contains(".map-workout-live-hud [role=radio]", "Vélo").click();
      cy.get(".map-workout-live-hud [aria-label='Vitesse (km/h)']").should(
        "be.visible",
      );
      recordRun(8, "Vélo");
      expectApiActivities(session, 1).then(([activity]) => {
        expect(activity.activityType, "sport").to.equal("bike");
      });
    });
  });

  it("« Démarrer une sortie » : choix du sport, puis sortie lancée sur les statistiques", () => {
    createAccount().then((session) => {
      visitAs(session, "/accueil");
      // Centré à l'écran : en haut, le bouton passerait sous l'en-tête fixe.
      cy.contains(".sq-home-start-hero", "Démarrer une sortie").click({
        scrollBehavior: "center",
      });
      cy.location("pathname").should("eq", "/enregistrer/sport");
      cy.contains("h1", "Quel sport ?").should("be.visible");
      cy.contains("[role=radio]:visible", "Natation").should("not.exist");
      cy.contains("[role=radio]:visible", "Randonnée").click();
      cy.contains("button:visible", "Lancer l'activité").click();

      // Arrivée sur les statistiques, sortie déjà démarrée dans le bon sport.
      cy.location("pathname").should("eq", "/enregistrer");
      cy.get(".sq-workout-stats-screen").should("be.visible");
      cy.contains(".sq-workout-activity-label", "Randonnée").should(
        "be.visible",
      );
      cy.contains(".sq-workout-status-badge", "En cours").should("be.visible");

      // Pendant la sortie, l'onglet « Enregistrer » y ramène au lieu du choix du sport.
      cy.get("ion-tab-button[tab=accueil]").click();
      cy.location("pathname").should("eq", "/accueil");
      cy.get("ion-tab-button[tab=enregistrer]").click();
      cy.location("pathname").should("eq", "/enregistrer");
      cy.contains("button:visible", /^Pause$/).should("exist");

      cy.wait(4000);
      cy.contains("button:visible", /^Terminer$/).click();
      cy.contains("ion-alert button", "Enregistrer l'activité").click();
      cy.location("pathname", { timeout: 15_000 }).should("eq", "/profil");
      expectApiActivities(session, 1).then(([activity]) => {
        expect(activity.activityType, "sport").to.equal("hike");
      });

      // Un retour arrière ne relance pas de sortie ; « Enregistrer » repropose le choix.
      cy.go("back");
      cy.location("pathname").should("eq", "/enregistrer");
      cy.contains("button:visible", /^Pause$/).should("not.exist");
      cy.get("ion-tab-button[tab=enregistrer]").click();
      cy.location("pathname").should("eq", "/enregistrer/sport");
      expectApiActivities(session, 1);
    });
  });

  it("« Annuler » dans la fenêtre de fin reprend la course sans rien perdre", () => {
    createAccount().then((session) => {
      visitAs(session, "/enregistrer");
      cy.contains(".map-workout-live-hud button", /^Démarrer$/, {
        timeout: 30_000,
      }).click();
      cy.wait(3000);
      cy.contains("button:visible", /^Terminer$/).click();
      cy.contains("ion-alert button", "Annuler").click();
      cy.contains("button:visible", /^Pause$/).should("exist");
      cy.location("pathname").should("eq", "/enregistrer");
      expectApiActivities(session, 0);
    });
  });
});
