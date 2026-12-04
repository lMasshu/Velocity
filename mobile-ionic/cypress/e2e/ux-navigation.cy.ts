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

/** Bouton radio du masquage du départ et de l'arrivée, par son libellé (« 500 m »). */
function optionRayon(libelle: string) {
  return cy
    .contains("fieldset", "Masquer le départ et l'arrivée")
    .contains("label", libelle)
    .find('input[type="radio"]');
}

describe("Navigation et contrôle utilisateur", () => {
  it("présente les quêtes quotidiennes de develop dans Défis", () => {
    visit("/defis");
    cy.contains(".sq-defis-daily-card", "Boucle").should("be.visible");
    cy.contains(".sq-defis-daily-card", "Défi de distance").should(
      "be.visible",
    );
  });
  beforeEach(() => {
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
    // Le propriétaire voit tout son tracé, ses extrémités et, en pointillés, la partie
    // masquée pour ses amis (rayon par défaut).
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .should("be.visible")
      .find("circle.sq-activity-trace-start, circle.sq-activity-trace-end")
      .should("have.length", 2);
    cy.contains("figcaption", "masqué pour tes amis (200 m autour").should(
      "be.visible",
    );
    optionRayon("200 m").should("be.checked");
    cy.get('[aria-label="Options d’export de la sortie"]').should("be.visible");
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
    // Sans carte, il n'y a rien à masquer.
    cy.contains("h2", "Confidentialité de la carte").should("not.exist");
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
  it("règle le masquage du départ et de l’arrivée, puis revient au rayon enregistré après un échec", () => {
    cy.viewport(390, 844);
    // Vraie réponse de l'API (fixture) : course de 1,28 km, rayon par défaut de 200 m.
    const sortie = "8aff8c77-f9cc-4551-b10a-87f2b3cf1bb1";
    const sortieApi = `**/api/activities/${sortie}`;
    cy.intercept("GET", sortieApi, { fixture: "owner-activity-detail.json" });
    cy.intercept("GET", `${sortieApi}/strava-export`, {
      statusCode: 422,
      body: { error: "Tracé indisponible" },
    });
    cy.intercept("PUT", `${sortieApi}/privacy`, {
      privacyRadiusMeters: 500,
    }).as("rayon");

    visit(`/activites/${sortie}`);
    cy.contains("h1", "Course à pied").should("be.visible");
    // Une suite en pointillés à chaque bout : ce que les amis ne verront pas.
    cy.get('svg[aria-label="Tracé de la sortie"]')
      .find("g.sq-activity-trace-hidden polyline.sq-activity-trace-line")
      .should("have.length", 2);
    cy.contains("figcaption", "masqué pour tes amis (200 m autour").should(
      "be.visible",
    );
    optionRayon("200 m").should("be.checked");

    optionRayon("500 m").check({ scrollBehavior: "center" });
    cy.wait("@rayon")
      .its("request.body")
      .should("deep.equal", { privacyRadiusMeters: 500 });
    cy.contains('[role="status"]', "Réglage enregistré.").should("be.visible");
    optionRayon("500 m").should("be.checked");
    cy.contains("figcaption", "masqué pour tes amis (500 m autour").should(
      "be.visible",
    );

    cy.intercept(
      { method: "PUT", url: `${sortieApi}/privacy`, times: 1 },
      { statusCode: 500, body: { error: "Erreur interne du serveur" } },
    ).as("rayonEnPanne");
    optionRayon("1 km").check({ scrollBehavior: "center" });
    cy.wait("@rayonEnPanne")
      .its("request.body")
      .should("deep.equal", { privacyRadiusMeters: 1000 });
    cy.contains(
      '[role="alert"]',
      "Le réglage n'a pas pu être enregistré. Réessaie.",
    ).should("be.visible");
    optionRayon("500 m").should("be.checked");
    optionRayon("1 km").should("not.be.checked");
    cy.contains("figcaption", "masqué pour tes amis (500 m autour").should(
      "be.visible",
    );
  });
  it("joue un fondu à chaque changement d’onglet et respecte la réduction des animations", () => {
    visit("/accueil");
    let mouvementReduit = false;
    cy.window().then((win) => {
      const media = win.matchMedia.bind(win);
      cy.stub(win, "matchMedia").callsFake((query: string) =>
        media(
          query === "(prefers-reduced-motion: reduce)"
            ? mouvementReduit
              ? "(min-width: 0px)"
              : "(max-width: 0px)"
            : query,
        ),
      );
    });
    cy.get("ion-router-outlet").then(($conteneur) => {
      cy.spy($conteneur[0], "animate").as("fondu");
    });
    const destinations = [
      ["parcours", "/parcours"],
      ["enregistrer", "/enregistrer/sport"],
      ["defis", "/defis"],
      ["amis", "/amis"],
      ["accueil", "/accueil"],
      ["parcours", "/parcours"],
    ];
    destinations.forEach(([onglet, chemin], index) => {
      cy.get(`ion-tab-button[tab="${onglet}"]`).click();
      cy.location("pathname").should("eq", chemin);
      cy.get("@fondu").should("have.callCount", index + 1);
    });
    cy.get('ion-tab-button[tab="parcours"]').click();
    cy.get("@fondu").should("have.callCount", destinations.length);
    cy.then(() => {
      mouvementReduit = true;
    });
    cy.get('ion-tab-button[tab="accueil"]').click();
    cy.location("pathname").should("eq", "/accueil");
    cy.get("@fondu").should("have.callCount", destinations.length);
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
    visit("/parcours");
    cy.contains("button", "Raccourcis").should("not.exist");
    cy.contains("ion-tab-button", "Parcours").should("be.visible");
    cy.contains("ion-tab-button", "Enregistrer").should("be.visible");
  });
  it("laisse le recentrage au-dessus du panneau des métriques", () => {
    cy.viewport(390, 844);
    visit("/enregistrer");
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
});
