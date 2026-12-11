import { stubPosition } from "../support/stubPosition";

function followNotification(index: number) {
  return {
    id: `suivi-${index}`,
    type: "follow",
    actor: { id: `joueur-${index}`, username: `Joueur ${index}`, level: 1 },
    read: false,
    followingBack: false,
    createdAt: "2026-11-30T10:00:00.000Z",
  };
}

/** Statistiques du détail affiché : les pages Ionic quittées restent montées. */
function statistiques() {
  return cy.get('[aria-label="Statistiques de la sortie"]:visible');
}

describe("Navigation et contrôle utilisateur", () => {
  it("présente les défis du jour de develop dans Défis", () => {
    visit("/defis");
    cy.contains(".sq-defis-daily-card", "Boucle").should("be.visible");
    cy.contains(".sq-defis-daily-card", "Distance libre").should("be.visible");
  });
  beforeEach(() => {
    cy.on("window:before:load", (win) => stubPosition(win));
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/coach/settings", {
      coachEnabled: false,
      coachGoalText: null,
      coachRaceDate: null,
    });
    cy.intercept("GET", "**/api/coach/weekly-report", {
      enabled: false,
      report: null,
    });
  });
  function visit(path: string) {
    cy.visit(path, {
      onBeforeLoad: (win) =>
        win.localStorage.setItem("stride_session_token", "fixture"),
    });
  }
  it("ouvre la dernière sortie et une autre sortie du profil, puis retrouve le bon écran après rechargement", () => {
    cy.viewport(375, 812);
    const velo = {
      id: "sortie-velo",
      playerId: "ux-player",
      activityType: "bike",
      startedAt: "2026-11-18T08:00:00Z",
      endedAt: "2026-11-18T08:30:00Z",
      createdAt: "2026-11-18T08:30:00Z",
      durationSeconds: 1800,
      distanceMeters: 10000,
      elevationGainMeters: 40,
      coordinates: [
        [2, 49],
        [2.1, 49.05],
      ],
    };
    const nage = {
      ...velo,
      id: "sortie-piscine",
      activityType: "swim",
      startedAt: "2026-11-12T08:00:00Z",
      endedAt: "2026-11-12T08:30:00Z",
      distanceMeters: 750,
      coordinates: [],
      external: {
        source: "apple-health",
        id: "nage",
        deviceName: "Apple Watch",
      },
    };
    cy.intercept("GET", "**/api/activities/me", { activities: [nage, velo] });
    cy.intercept("GET", "**/api/activities/me/summary*", {
      activities: [velo],
    });
    cy.intercept("GET", "**/api/activities/sortie-velo", velo);
    cy.intercept("GET", "**/api/activities/sortie-piscine", nage);
    cy.intercept("GET", "**/api/activities/*/strava-export", {
      statusCode: 422,
      body: { error: "Tracé indisponible" },
    });
    visit("/accueil");
    cy.get('a[aria-label="Dernière sortie"]').click({
      scrollBehavior: "center",
    });
    cy.location("pathname").should("eq", "/activites/sortie-velo");
    cy.contains("h1", "Vélo").should("be.visible");
    statistiques()
      .contains("dt", "Vitesse moyenne")
      .next("dd")
      .should("have.text", "20,0 km/h");
    // Le propriétaire voit tout son tracé, avec son départ et son arrivée.
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .should("be.visible")
      .find("circle.sq-activity-trace-start, circle.sq-activity-trace-end")
      .should("have.length", 2);
    cy.get('[aria-label="Options de la sortie"]').should("be.visible");
    cy.reload();
    cy.get('button[aria-label="Retour à l’accueil"]').click();
    cy.location("pathname").should("eq", "/accueil");
    visit("/profil");
    cy.contains('[role="tab"]', "Activités").click();
    cy.contains(".sq-profile-activity-card h3", "Natation").click({
      scrollBehavior: "center",
    });
    cy.location("pathname").should("eq", "/activites/sortie-piscine");
    cy.contains("h1", "Natation")
      .should("be.visible")
      .parent()
      .should("contain.text", "Apple Watch");
    statistiques()
      .contains("dt", "Distance")
      .next("dd")
      .should("have.text", "750 m");
    statistiques()
      .contains("dt", "Allure moyenne")
      .next("dd")
      .should("have.text", "4'00\"/100 m");
    statistiques().contains("dt", "Dénivelé positif").should("not.exist");
    cy.contains("Aucun tracé GPS disponible").should("be.visible");
    cy.get("table").should("not.exist");
    cy.get('[role="slider"]').should("not.exist");
    cy.reload();
    cy.get('button[aria-label="Retour aux activités du profil"]').click();
    cy.location("pathname").should("eq", "/profil");
    cy.contains('[role="tab"]', "Activités").should(
      "have.attr",
      "aria-selected",
      "true",
    );
    cy.get(".sq-profile-activity-card").should("have.length", 2);
  });
  it("montre au propriétaire tout le tracé de sa sortie, relié au curseur des graphiques", () => {
    cy.viewport(390, 844);
    // Vraie réponse de l'API (fixture) : course de 1,28 km, coupée par une pause et par
    // une perte du GPS.
    const sortie = "8aff8c77-f9cc-4551-b10a-87f2b3cf1bb1";
    const sortieApi = `**/api/activities/${sortie}`;
    cy.intercept("GET", sortieApi, { fixture: "owner-activity-detail.json" });
    cy.intercept("GET", `${sortieApi}/strava-export`, {
      statusCode: 422,
      body: { error: "Tracé indisponible" },
    });

    visit(`/activites/${sortie}`);
    cy.contains("h1", "Course à pied").should("be.visible");
    statistiques()
      .contains("dt", "Distance")
      .next("dd")
      .should("have.text", "1,28 km");

    // Une suite par partie de la sortie, le départ et l'arrivée marqués. La carte est
    // cachée aux abonnés (réglage par défaut) : la légende le dit, sans pointillés.
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .should("be.visible")
      .find("polyline.sq-activity-trace-line")
      .should("have.length", 3);
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .find("circle.sq-activity-trace-start, circle.sq-activity-trace-end")
      .should("have.length", 2);
    cy.get("polyline.sq-activity-trace-line.is-muted").should("not.exist");

    // Épinglée au-dessus des graphiques, la carte garde les proportions de son tracé :
    // le fond Mapbox, demandé aux mêmes dimensions, s'étirait sinon sous le tracé.
    cy.get('svg[aria-label="Tracé de la sortie"]').should(($svg) => {
      const [, , largeur, hauteur] = String($svg.attr("viewBox"))
        .split(" ")
        .map(Number);
      const boite = $svg[0].getBoundingClientRect();
      expect(boite.width / boite.height).to.be.closeTo(largeur / hauteur, 0.02);
    });
    cy.contains(".sq-activity-detail-map-caption", "Toi seul vois cette carte.")
      .should("be.visible")
      .contains("a", "Régler la carte de tes sorties")
      .should("have.attr", "href", "/parametres/confidentialite");

    // Le curseur des graphiques place un point sur la carte.
    cy.get('[role="slider"][aria-label="Position sur la sortie"]')
      .should("have.attr", "aria-valuetext", "Aucun point choisi")
      .type("{end}", { scrollBehavior: "center" });
    cy.get('[role="slider"]')
      .invoke("attr", "aria-valuetext")
      .should("match", /^1,28 km/);
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .find("circle.sq-activity-trace-cursor")
      .should("exist");
  });
  it("règle la carte de ses sorties depuis la légende du détail", () => {
    cy.viewport(320, 640);
    const sortie = "8aff8c77-f9cc-4551-b10a-87f2b3cf1bb1";
    cy.intercept("GET", `**/api/activities/${sortie}`, {
      fixture: "owner-activity-detail.json",
    });
    cy.intercept("GET", `**/api/activities/${sortie}/strava-export`, {
      statusCode: 422,
      body: { error: "Tracé indisponible" },
    });
    cy.intercept("GET", "**/api/players/me/blocked", { players: [] });
    cy.fixture<object>("ux-player.json").then((joueur) => {
      cy.intercept("PUT", "**/api/players/me/track-privacy", (requete) => {
        requete.reply({
          ...joueur,
          trackVisibility: requete.body.visibility,
          trackMaskMeters: requete.body.maskMeters,
        });
      }).as("reglage");
    });

    visit(`/activites/${sortie}`);
    cy.contains("a", "Régler la carte de tes sorties").click({
      scrollBehavior: "center",
    });
    cy.location("pathname").should("eq", "/parametres/confidentialite");

    cy.contains('[role="radio"]:visible', "Moi seulement").should(
      "have.attr",
      "aria-checked",
      "true",
    );
    cy.contains('[role="radio"]:visible', "Mes abonnés").click();
    cy.wait("@reglage")
      .its("request.body")
      .should("deep.equal", { visibility: "followers", maskMeters: 200 });
    cy.contains('[role="status"]:visible', "Réglage enregistré.");

    cy.get('fieldset:visible input[type="radio"]').should("have.length", 6);
    cy.contains("fieldset:visible label", "500 m").click();
    cy.wait("@reglage")
      .its("request.body")
      .should("deep.equal", { visibility: "followers", maskMeters: 500 });
    cy.contains("fieldset:visible label", "500 m")
      .find("input")
      .should("be.checked");
    cy.document().should((doc) => {
      expect(doc.documentElement.scrollWidth).to.equal(320);
    });
  });
  it("change d’onglet sans faire clignoter le contenu de la page", () => {
    visit("/accueil");
    cy.get("ion-router-outlet").then(($conteneur) => {
      cy.spy($conteneur[0], "animate").as("fondu");
    });
    const destinations = [
      ["parcours", "/parcours", "Parcours"],
      ["enregistrer", "/enregistrer/sport", "Nouvelle activité"],
      ["defis", "/defis", "Défis"],
      ["amis", "/amis", "Amis"],
      ["accueil", "/accueil", "Velocity"],
      ["parcours", "/parcours", "Parcours"],
    ];
    for (const [onglet, chemin, titre] of destinations) {
      cy.get(`ion-tab-button[tab="${onglet}"]`).click();
      cy.location("pathname").should("eq", chemin);
      cy.get("ion-router-outlet > .ion-page").should(($pages) => {
        const $visible = $pages.filter(":visible");
        expect($visible).to.have.length(1);
        expect($visible.find("ion-title")).to.have.text(titre);
      });
      cy.get("@fondu").should("not.have.been.called");
    }
  });
  it("centre le titre entre les actions et mémorise le mode choisi dans les paramètres", () => {
    visit("/accueil");
    for (const largeur of [320, 375, 403, 1280]) {
      cy.viewport(largeur, 800);
      cy.get(".top-bar ion-title").should(($titre) => {
        const titre = $titre[0];
        const barre = titre.closest("ion-toolbar")!;
        const texte = titre.ownerDocument.createRange();
        texte.selectNodeContents(titre);
        const rect = texte.getBoundingClientRect();
        const cadre = barre.getBoundingClientRect();
        const gauche = barre
          .querySelector('[slot="start"]')!
          .getBoundingClientRect();
        const droite = barre
          .querySelector('[slot="end"]')!
          .getBoundingClientRect();
        expect(rect.width).to.be.greaterThan(0);
        expect(rect.left).to.be.at.least(gauche.right);
        expect(rect.right).to.be.at.most(droite.left);
        expect(rect.left + rect.width / 2).to.be.closeTo(
          cadre.left + cadre.width / 2,
          1,
        );
      });
    }
    cy.get('[aria-label="Paramètres"]').click();
    cy.get('a[href="/parametres/apparence"]').click();
    cy.location("pathname").should("eq", "/parametres/apparence");
    cy.get("html").then(($html) => {
      const attendu = $html.attr("data-theme") === "dark" ? "light" : "dark";
      cy.contains("ion-toggle", "Mode sombre").click();
      cy.get("html").should("have.attr", "data-theme", attendu);
      visit("/accueil");
      cy.get("html").should("have.attr", "data-theme", attendu);
    });
  });
  it("signale le débordement puis retire l'indice au bout du rail", () => {
    cy.viewport(320, 720);
    cy.intercept("GET", "**/api/notifications*", {
      notifications: [followNotification(1)],
      unreadCount: 12,
    });
    visit("/notifications");
    cy.get(".sq-rail-more").should("be.visible").click();
    cy.get(".notif-filters").scrollTo("right");
    cy.get(".sq-rail-more").should("not.exist");
  });
  it("annule tout lire et garde les lectures ultérieures", () => {
    cy.viewport(390, 844);
    const notifications = [followNotification(1), followNotification(2)];
    const unread = () =>
      notifications.filter((notification) => !notification.read).length;
    cy.intercept("GET", "**/api/notifications*", (req) => {
      req.reply({ notifications, unreadCount: unread() });
    });
    cy.intercept("PUT", "**/api/notifications/read-state", (req) => {
      for (const notification of notifications) {
        if (!req.body.ids || req.body.ids.includes(notification.id)) {
          notification.read = req.body.read;
        }
      }
      req.reply({ unreadCount: unread() });
    }).as("lectureNotifications");
    visit("/notifications");
    cy.get(".notif-card.is-unread").should("have.length", 2);
    cy.contains("ion-button", "Tout lire").click();
    cy.wait("@lectureNotifications");
    cy.window().then((win) => {
      notifications.unshift(followNotification(3));
      win.dispatchEvent(new Event("focus"));
    });
    cy.contains(".notif-card.is-unread", "Joueur 3").click();
    cy.wait("@lectureNotifications");
    cy.contains(".sq-toast button", "Annuler").click();
    cy.get(".notif-card.is-unread").should("have.length", 2);
    cy.contains(".notif-card", "Joueur 3").should("have.class", "is-read");
  });
  it("assombrit le fond et restaure le focus de la carte coach", () => {
    cy.viewport(390, 844);
    visit("/accueil");
    cy.get(".sq-home-coach-card").focus().click();
    cy.get("ion-modal.guild-master-modal")
      .shadow()
      .find("ion-backdrop")
      .should(($el) => {
        expect(Number(getComputedStyle($el[0]).opacity)).to.be.greaterThan(0);
      });
    cy.get("ion-modal [aria-label='Fermer']").click();
    cy.get("ion-modal").should("not.be.visible");
    cy.get(".sq-home-coach-card").should("have.focus");
  });
  it("garde Parcours et Enregistrer dans les onglets sans menu redondant", () => {
    cy.viewport(1280, 900);
    cy.intercept("GET", "**/api/routes?*", { routes: [] }).as(
      "parcoursProches",
    );
    visit("/parcours");
    cy.contains("button", "Raccourcis").should("not.exist");
    cy.contains("ion-tab-button", "Parcours").should("be.visible");
    cy.contains("ion-tab-button", "Enregistrer").should("be.visible");
    cy.wait("@parcoursProches")
      .its("request.query")
      .should("include", { lat: "45.7578", lng: "4.832" });
  });
  it("laisse le recentrage au-dessus du panneau des métriques", () => {
    cy.viewport(390, 844);
    // Sans sortie en cours, /enregistrer renvoie au choix du sport.
    visit("/enregistrer");
    cy.location("pathname").should("eq", "/enregistrer/sport");
    cy.contains("button:visible", "Lancer l'activité").click();
    cy.contains("button", "Carte GPS").click();
    cy.get(".sq-workout-hud").should("be.visible");
    cy.get(".locate-btn").should((button) => {
      const control = button[0].getBoundingClientRect();
      const hud = button[0].ownerDocument
        .querySelector(".sq-workout-hud")
        ?.getBoundingClientRect();
      expect(Boolean(hud)).to.equal(true);
      if (!hud) throw new Error("Panneau des métriques introuvable");
      expect(control.bottom).to.be.lessThan(hud.top);
    });
  });
  it("place le statut du défi collectif sous les onglets, sans recouvrir l’en-tête des statistiques", () => {
    // Région au nom le plus long, sur l’écran le plus étroit visé.
    const region = "Provence-Alpes-Côte d'Azur";
    cy.viewport(320, 640);
    // Une course en mouvement : ses relevés partent au défi collectif.
    cy.on("window:before:load", (win) => {
      let step = 0;
      const position = () =>
        ({
          coords: {
            latitude: 43.2965 + step * 0.00002,
            longitude: 5.3698 + step * 0.00002,
            accuracy: 5,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: 3,
          },
          timestamp: Date.now(),
        }) as unknown as GeolocationPosition;
      Object.defineProperty(win.navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: (success: PositionCallback) =>
            win.setTimeout(() => success(position()), 20),
          watchPosition: (success: PositionCallback) =>
            win.setInterval(() => {
              step += 1;
              success(position());
            }, 1000),
          clearWatch: (id: number) => win.clearInterval(id),
        },
      });
    });
    cy.intercept("GET", /\/api\/raids\?/, [
      {
        id: "93",
        name: region,
        maxHealth: 2_500_000,
        currentHealth: 875_000,
        personalDamage: 1_234_567,
        status: "active",
        scope: "regional",
        regionCode: "93",
        regionName: region,
        imageUrl: null,
        expiresAt: "2099-01-01T00:00:00.000Z",
        runWeight: 1,
        bikeWeight: 1,
        swimWeight: 1,
        elevationWeight: 0,
        zone: null,
      },
    ]);
    cy.intercept("POST", "**/api/raids/region", { regionCode: "93" });
    cy.intercept("GET", "**/api/raids/events", {
      headers: { "content-type": "text/event-stream" },
      body: "",
    });
    cy.intercept("GET", /\/api\/raids\/batches\/[^/]+$/, {
      statusCode: 404,
      body: {},
    });
    cy.intercept("POST", /\/api\/raids\/batches\/async$/, {
      statusCode: 404,
      body: {},
    });
    cy.intercept("POST", /\/api\/raids\/batches$/, (request) =>
      request.reply({
        recordingId: request.body.recordingId,
        targetRaidId: "93",
        contributions: [],
      }),
    );
    // « Lancer l'activité » démarre la sortie directement sur les statistiques.
    visit("/enregistrer/sport");
    cy.contains("button:visible", "Lancer l'activité").click();
    cy.contains("button", "Statistiques").click();
    cy.contains(".map-workout-challenge-status", region, {
      timeout: 30_000,
    }).should((status) => {
      const bottom = status[0].getBoundingClientRect().bottom;
      const header = status[0].ownerDocument
        .querySelector(".sq-workout-stats-header")
        ?.getBoundingClientRect();
      expect(Boolean(header)).to.equal(true);
      if (!header) throw new Error("En-tête des statistiques introuvable");
      expect(bottom).to.be.at.most(header.top);
    });
  });
});
