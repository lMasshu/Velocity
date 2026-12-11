/*
 * Recette des équipes et des duels (#150) contre l'API réelle : deux équipes, deux capitaines
 * et six comptes neufs. Les tests se suivent et partagent les comptes inscrits dans `before()`,
 * car l'inscription est limitée à 10 par minute et par adresse IP. Chaque parcours visible
 * passe par l'interface ; l'API prépare le reste et vérifie ce que l'écran ne montre pas.
 */

import {
  actionDuDuel,
  alerteOuverte,
  champ,
  menuOuvert,
  ouvrirSectionEquipe,
  REGLAGE_DES_SUITES,
} from "../support/equipes";

const API = `${Cypress.expose("apiUrl")}/api`;
const RUN = `${Date.now().toString(36)}${Cypress._.random(1000, 9999)}`;
const MOT_DE_PASSE = "Recette-Equipes-2026!";
const ALPHA = `Foulées ${RUN}`;
const BRAVO = `Rapides ${RUN}`;
const MINUTE = 60_000;
const HEURE = 60 * MINUTE;

interface Compte {
  id: string;
  username: string;
  token: string;
}

interface JoueurDuDuel {
  player: { id: string };
}

let alice: Compte;
let bob: Compte;
let chloe: Compte;
let dan: Compte;
let hugo: Compte;
let ines: Compte;
let duelId = "";

function inscrire(prenom: string): Cypress.Chainable<Compte> {
  const username = `${prenom}_${RUN}`;
  return cy
    .request("POST", `${API}/auth/register`, {
      email: `recette.${username}@cypress.local`,
      username,
      password: MOT_DE_PASSE,
    })
    .then(({ body }) => ({ id: body.player.id, username, token: body.token }));
}

/** Requête authentifiée ; le statut est vérifié par l'appelant. */
function appeler(
  compte: Compte,
  method: Cypress.HttpMethod,
  chemin: string,
  body?: Cypress.RequestBody,
) {
  return cy.request({
    method,
    url: `${API}${chemin}`,
    headers: { Authorization: `Bearer ${compte.token}` },
    body,
    failOnStatusCode: false,
  });
}

function visiter(compte: Compte, chemin: string) {
  cy.visit(chemin, {
    onBeforeLoad: (win) =>
      win.localStorage.setItem("stride_session_token", compte.token),
  });
}

/** Sortie de 30 min sans tracé, commencée à `debut` (millisecondes). */
function enregistrerSortie(
  compte: Compte,
  activityType: "run" | "bike",
  distanceMeters: number,
  debut: number,
) {
  const durationSeconds = 30 * 60;
  appeler(compte, "POST", "/activities", {
    activityType,
    startedAt: new Date(debut).toISOString(),
    endedAt: new Date(debut + durationSeconds * 1000).toISOString(),
    durationSeconds,
    distanceMeters,
  })
    .its("status")
    .should("eq", 201);
}

/** Accepte par l'API l'invitation en attente de l'équipe `equipe`. */
function accepterInvitation(compte: Compte, equipe: string) {
  appeler(compte, "GET", "/teams/invitations").then(({ status, body }) => {
    expect(status).to.eq(200);
    const invitation = body.invitations.find(
      (item: { team: { name: string } }) => item.team.name === equipe,
    );
    expect(invitation, `invitation de l’équipe ${equipe}`).to.be.an("object");
    appeler(compte, "POST", `/teams/invitations/${invitation.id}/accept`)
      .its("status")
      .should("eq", 200);
  });
}

function inviterParLaRecherche(compte: Compte) {
  ouvrirSectionEquipe("Membres");
  champ("Rechercher un joueur à inviter").clear().type(compte.username);
  cy.get(`button[aria-label="Inviter ${compte.username}"]`).click();
  cy.get(`button[aria-label="Invitation envoyée à ${compte.username}"]`).should(
    "have.attr",
    "aria-disabled",
    "true",
  );
  cy.contains(
    '[role="status"]',
    `Invitation envoyée à ${compte.username}.`,
  ).should("be.visible");
}

function ouvrirDuel(adversaire: string) {
  ouvrirSectionEquipe("Duels");
  // Le bouton de la carte nomme l'action attendue (« Répondre au duel »…) ou « Voir le duel ».
  cy.contains(".sq-duel-card", `Contre ${adversaire}`)
    .find(".sq-duel-card-open")
    .click();
  // Duel proposé : déplié dans sa carte, sans titre ; les autres ouvrent le détail.
  cy.contains(".sq-duel-detail", adversaire).should("be.visible");
}

function cocherCandidat(compte: Compte) {
  cy.contains(".sq-duel-candidate", compte.username)
    .find('input[type="checkbox"]')
    .check();
}

describe(
  "Recette des équipes et des duels : deux équipes, deux capitaines",
  REGLAGE_DES_SUITES,
  () => {
    before(() => {
      inscrire("alice").then((compte) => {
        alice = compte;
      });
      inscrire("bob").then((compte) => {
        bob = compte;
      });
      inscrire("chloe").then((compte) => {
        chloe = compte;
      });
      inscrire("dan").then((compte) => {
        dan = compte;
      });
      inscrire("hugo").then((compte) => {
        hugo = compte;
      });
      inscrire("ines").then((compte) => {
        ines = compte;
      });
      // Alice et Chloé se suivent mutuellement, puis Chloé passe son compte en privé.
      cy.then(() => {
        appeler(alice, "PUT", `/friends/${chloe.id}`)
          .its("status")
          .should("eq", 204);
        appeler(chloe, "PUT", `/friends/${alice.id}`)
          .its("status")
          .should("eq", 204);
        appeler(chloe, "PUT", "/players/me/visibility", {
          accountVisibility: "private",
        })
          .its("status")
          .should("eq", 200);
      });
    });

    beforeEach(() => {
      cy.viewport(390, 844);
    });

    it("Alice crée son équipe par l’interface et invite trois joueurs, dont une amie au compte privé", () => {
      visiter(alice, "/amis?onglet=equipes");
      cy.contains("Aucune invitation pour le moment.").should("be.visible");
      champ("Nom de l’équipe").type(ALPHA);
      cy.get('[role="radiogroup"][aria-label="Sport de la semaine"]')
        .contains('[role="radio"]', "Course")
        .click();
      cy.contains("button", "Créer l’équipe").click();
      cy.contains(
        ".sq-teams-notice",
        `Tu as créé l’équipe ${ALPHA} : tu en es le capitaine.`,
      ).should("be.visible");
      cy.contains(".sq-team-fact", "Tu es capitaine").should("be.visible");

      inviterParLaRecherche(bob);
      inviterParLaRecherche(chloe);
      inviterParLaRecherche(dan);
      cy.get('[aria-label="Invitations en attente"] > li').should(
        "have.length",
        3,
      );
      cy.contains(
        '[aria-label="Invitations en attente"] > li',
        chloe.username,
      ).should("contain.text", "compte privé");
    });

    it("Bob accepte par l’interface, Dan refuse depuis sa notification et Chloé accepte", () => {
      accepterInvitation(chloe, ALPHA);

      visiter(bob, "/amis?onglet=equipes");
      cy.contains('[aria-label="Invitations reçues"] > li', ALPHA).should(
        "contain.text",
        `Invitation de ${alice.username}`,
      );
      cy.get(
        `button[aria-label="Accepter l’invitation de l’équipe ${ALPHA}"]`,
      ).click();
      cy.contains(
        ".sq-teams-notice",
        `Tu as rejoint l’équipe ${ALPHA}.`,
      ).should("be.visible");
      cy.contains(".sq-team-fact", "Tu es membre").should("be.visible");
      cy.contains(".sq-team-fact", "3 membres").should("be.visible");

      visiter(dan, "/notifications");
      cy.contains(
        '[role="link"]',
        `L’équipe « ${ALPHA} » t’invite à la rejoindre.`,
      ).click();
      cy.location("pathname").should("eq", "/amis");
      cy.location("search").should("eq", "?onglet=equipes");
      cy.get(
        `button[aria-label="Refuser l’invitation de l’équipe ${ALPHA}"]`,
      ).click();
      cy.contains(
        '[role="status"]',
        `Invitation de l’équipe ${ALPHA} refusée.`,
      ).should("be.visible");
      cy.contains("Aucune invitation pour le moment.").should("be.visible");

      // Toutes les invitations d'Alice ont reçu une réponse.
      appeler(alice, "GET", "/teams/me/invitations").then(
        ({ status, body }) => {
          expect(status).to.eq(200);
          expect(body.invitations).to.deep.equal([]);
        },
      );

      // L'équipe adverse, préparée par l'API : Hugo capitaine, Ines membre.
      appeler(hugo, "POST", "/teams", { name: BRAVO, sport: "run" })
        .its("status")
        .should("eq", 201);
      appeler(hugo, "POST", "/teams/me/invitations", { playerId: ines.id })
        .its("status")
        .should("eq", 201);
      accepterInvitation(ines, BRAVO);
    });

    it("le classement hebdomadaire ne montre la distance d’un compte privé qu’à ses amis réciproques, puis Alice transmet son rôle", () => {
      appeler(alice, "GET", "/teams/me/leaderboard").then(
        ({ status, body }) => {
          expect(status).to.eq(200);
          // Sorties de la semaine UTC du classement, commencées il y a deux heures au plus.
          const debut = Math.max(
            Date.parse(body.week.start) + MINUTE,
            Date.now() - 2 * HEURE,
          );
          enregistrerSortie(alice, "run", 5000, debut);
          enregistrerSortie(bob, "run", 3000, debut);
          // Une sortie d'un autre sport que celui de l'équipe ne compte pas.
          enregistrerSortie(bob, "bike", 20000, debut + 40 * MINUTE);
          enregistrerSortie(chloe, "run", 4000, debut);
        },
      );

      // Bob n'est pas ami réciproque de Chloé : ni rang ni distance pour elle.
      appeler(bob, "GET", "/teams/me/leaderboard").then(({ status, body }) => {
        expect(status).to.eq(200);
        expect(body.sport).to.eq("run");
        expect(
          body.entries.map(
            (entry: JoueurDuDuel & { distanceMeters: number }) => [
              entry.player.id,
              entry.distanceMeters,
            ],
          ),
        ).to.deep.equal([
          [alice.id, 5000],
          [bob.id, 3000],
        ]);
        expect(body.unranked).to.have.length(1);
        expect(Object.keys(body.unranked[0]).sort()).to.deep.equal([
          "player",
          "role",
        ]);
        expect(body.unranked[0].player.id).to.eq(chloe.id);
      });

      visiter(bob, "/amis?onglet=equipes");
      cy.get('[aria-label="Classement de la semaine"] > li').should(
        ($lignes) => {
          expect($lignes).to.have.length(2);
          expect($lignes.eq(0).text())
            .to.contain(alice.username)
            .and.contain("5,0 km");
          expect($lignes.eq(1).text())
            .to.contain("(toi)")
            .and.contain("3,0 km")
            .and.match(/1\ssortie/);
        },
      );
      cy.get('[aria-label="Distances privées"] > li')
        .should("have.length", 1)
        .and("contain.text", chloe.username)
        .and("contain.text", "Distance privée");

      visiter(alice, "/amis?onglet=equipes");
      cy.get('[aria-label="Classement de la semaine"] > li').should(
        ($lignes) => {
          expect($lignes).to.have.length(3);
          expect($lignes.eq(0).text())
            .to.contain("(toi)")
            .and.contain("5,0 km");
          expect($lignes.eq(1).text())
            .to.contain(chloe.username)
            .and.contain("4,0 km");
          expect($lignes.eq(2).text())
            .to.contain(bob.username)
            .and.contain("3,0 km");
        },
      );
      cy.get('[aria-label="Distances privées"]').should("not.exist");
      ouvrirSectionEquipe("Membres");
      cy.get('[aria-label="Membres de l’équipe"] > li').should(
        "have.length",
        3,
      );
      cy.contains("Aucune invitation en attente.").should("be.visible");

      cy.get(`button[aria-label="Gérer ${bob.username}"]`).click();
      menuOuvert()
        .contains("button", "Transmettre le rôle de capitaine")
        .click();
      alerteOuverte()
        .should("contain.text", `Transmettre le rôle à ${bob.username} ?`)
        .contains("button", "Transmettre")
        .click();
      cy.contains(
        '[role="status"]',
        `${bob.username} est maintenant capitaine.`,
      ).should("be.visible");
      cy.contains(".sq-team-fact", "Tu es membre").should("be.visible");
    });

    it("Bob, nouveau capitaine, propose un duel que Hugo accepte par l’interface", () => {
      visiter(bob, "/amis?onglet=equipes");
      ouvrirSectionEquipe("Duels");
      cy.contains(".sq-team-fact", "Tu es capitaine").should("be.visible");
      cy.contains("button", "Proposer un duel").click();
      champ("Rechercher l’équipe adverse").type(BRAVO);
      cy.get(`button[aria-label="Choisir l’équipe ${BRAVO}"]`).click();
      cy.get('[role="radiogroup"][aria-label="Sport du duel"]')
        .contains('[role="radio"]', "Course")
        .should("have.attr", "aria-checked", "true");
      champ("Participants par équipe").select("2");
      cy.contains("button", "Proposer le duel").click();
      cy.contains(
        '[role="status"]',
        `Duel proposé à l’équipe ${BRAVO}.`,
      ).should("be.visible");
      cy.contains(".sq-duel-card", `Contre ${BRAVO}`)
        .find(".sq-duel-badge")
        .should("have.text", "Proposé");

      appeler(bob, "GET", "/duels").then(({ status, body }) => {
        expect(status).to.eq(200);
        const propose = body.duels.find(
          (item: { opponent: { name: string } }) =>
            item.opponent.name === BRAVO,
        );
        expect(propose, "duel proposé").to.be.an("object");
        duelId = propose.id;
      });

      visiter(hugo, "/amis?onglet=equipes&section=duels");
      cy.contains(".sq-duel-card", `Contre ${ALPHA}`).should(
        "contain.text",
        "Répondre au duel",
      );
      ouvrirDuel(ALPHA);
      actionDuDuel("Accepter le duel").click();
      cy.contains(
        '[role="status"]',
        "Duel accepté : chaque équipe a jusqu’au",
      ).should("be.visible");
      cy.contains(".sq-duel-card", `Contre ${ALPHA}`)
        .find(".sq-duel-badge")
        .should("have.text", "En préparation");
    });

    it("le duel reste en préparation tant qu’il manque une confirmation, puis commence à la dernière", () => {
      // Bob sélectionne Alice et lui-même, puis confirme sa participation.
      visiter(bob, "/amis?onglet=equipes");
      // La carte « Compléter la sélection » ouvre directement la liste à cocher.
      ouvrirDuel(BRAVO);
      cocherCandidat(bob);
      cocherCandidat(alice);
      cy.contains(
        ".sq-duel-selection button",
        "Enregistrer la sélection",
      ).click();
      cy.contains(
        '[role="status"]',
        "Sélection enregistrée : 2 joueurs sur 2.",
      ).should("be.visible");
      actionDuDuel("Confirmer ma participation").click();
      cy.contains(
        ".sq-duel-confirm button",
        "Je confirme ma participation",
      ).click();
      cy.contains(
        '[role="status"]',
        "Participation confirmée. Le duel commencera quand chaque équipe comptera 2 participants confirmés.",
      ).should("be.visible");

      appeler(alice, "PUT", `/duels/${duelId}/confirmation`).then(
        ({ status, body }) => {
          expect(status).to.eq(200);
          expect(body.duel.status).to.eq("preparing");
          expect(body.duel.myTeam.confirmedCount).to.eq(2);
        },
      );
      // Hugo ne sélectionne que lui-même : un côté complet ne suffit pas à démarrer le duel.
      appeler(hugo, "PUT", `/duels/${duelId}/selection`, {
        playerIds: [hugo.id],
      })
        .its("status")
        .should("eq", 200);
      appeler(hugo, "PUT", `/duels/${duelId}/confirmation`).then(
        ({ status, body }) => {
          expect(status).to.eq(200);
          expect(body.duel.status).to.eq("preparing");
          expect(body.duel.startsAt).to.eq(null);
          expect(body.duel.myTeam.confirmedCount).to.eq(1);
          expect(body.duel.opponent.confirmedCount).to.eq(2);
        },
      );

      visiter(hugo, "/amis?onglet=equipes");
      ouvrirDuel(ALPHA);
      cy.get(".sq-duel-detail .sq-duel-badge").should(
        "have.text",
        "En préparation",
      );
      cy.contains(
        '[aria-label="Équipes du duel"] > li',
        `${BRAVO} 1/2 confirmé`,
      ).should("be.visible");
      cy.contains(
        '[aria-label="Équipes du duel"] > li',
        `${ALPHA} 2/2 confirmés`,
      ).should("be.visible");
      // Sélection incomplète : la carte l'ouvre directement.
      cocherCandidat(ines);
      cy.contains(
        ".sq-duel-selection button",
        "Enregistrer la sélection",
      ).click();
      cy.contains(
        '[role="status"]',
        "Sélection enregistrée : 2 joueurs sur 2.",
      ).should("be.visible");
      // Une sélection ne démarre jamais le duel : Ines doit encore confirmer.
      cy.get(".sq-duel-detail .sq-duel-badge").should(
        "have.text",
        "En préparation",
      );

      visiter(ines, "/amis?onglet=equipes&section=duels");
      cy.contains(".sq-duel-card", `Contre ${ALPHA}`).should(
        "contain.text",
        "Confirmer ma participation",
      );
      // La carte « Confirmer ma participation » ouvre directement la confirmation.
      ouvrirDuel(ALPHA);
      cy.contains(
        ".sq-duel-confirm",
        "Le duel démarre dès ta confirmation : tu es le dernier attendu.",
      ).should("be.visible");
      cy.contains(
        ".sq-duel-confirm button",
        "Je confirme ma participation",
      ).click();
      cy.contains(
        '[role="status"]',
        "Le duel a commencé ! Compétition jusqu’au",
      ).should("be.visible");
      cy.get(".sq-duel-detail .sq-duel-badge").should("have.text", "En cours");
    });

    it("les listes sont figées au départ : seules les sorties des participants confirmés comptent", () => {
      appeler(bob, "PUT", `/duels/${duelId}/selection`, {
        playerIds: [bob.id, chloe.id],
      }).then(({ status, body }) => {
        expect(status).to.eq(409);
        expect(body.code).to.eq("DUEL_NOT_PREPARING");
      });
      appeler(bob, "DELETE", `/duels/${duelId}`).then(({ status, body }) => {
        expect(status).to.eq(409);
        expect(body.code).to.eq("DUEL_NOT_CANCELLABLE");
      });

      // Alice quitte son équipe et continue de compter ; Dan la rejoint et ne compte pas.
      appeler(alice, "DELETE", "/teams/me/membership")
        .its("status")
        .should("eq", 204);
      appeler(bob, "POST", "/teams/me/invitations", { playerId: dan.id })
        .its("status")
        .should("eq", 201);
      accepterInvitation(dan, ALPHA);

      appeler(bob, "GET", `/duels/${duelId}`).then(({ status, body }) => {
        expect(status).to.eq(200);
        expect(body.duel.status).to.eq("active");
        // Sorties commencées pendant la compétition ; le vélo n'est pas le sport du duel.
        const debut = Date.parse(body.duel.startsAt) + 1000;
        enregistrerSortie(alice, "run", 4000, debut);
        enregistrerSortie(chloe, "run", 5000, debut);
        enregistrerSortie(dan, "run", 6000, debut);
        enregistrerSortie(ines, "run", 2500, debut);
        enregistrerSortie(hugo, "bike", 10000, debut);
      });

      appeler(dan, "GET", `/duels/${duelId}`).then(({ status, body }) => {
        expect(status).to.eq(200);
        expect(body.duel.me).to.deep.equal({
          role: "member",
          selected: false,
          confirmed: false,
          contributionMeters: null,
        });
        expect(body.duel.myTeam.selectedCount).to.eq(2);
        expect(
          body.duel.lineup.map((entry: JoueurDuDuel) => entry.player.id),
        ).to.have.members([alice.id, bob.id]);
        expect(body.duel.myTeam.distanceMeters).to.eq(4000);
        expect(body.duel.opponent.distanceMeters).to.eq(2500);
      });
      appeler(alice, "GET", `/duels/${duelId}`).then(({ status, body }) => {
        expect(status).to.eq(200);
        expect(body.duel.me).to.deep.equal({
          role: null,
          selected: true,
          confirmed: true,
          contributionMeters: 4000,
        });
        // Alice n'est plus membre de son côté : la sélection ne lui est plus montrée.
        expect(body.duel.lineup).to.eq(null);
      });
      appeler(hugo, "GET", `/duels/${duelId}`).then(({ status, body }) => {
        expect(status).to.eq(200);
        expect(body.duel.myTeam.distanceMeters).to.eq(2500);
        expect(body.duel.opponent.distanceMeters).to.eq(4000);
        expect(body.duel.me.contributionMeters).to.eq(0);
        // Les participants adverses sont listés (#199), jamais leurs contributions ni aucun
        // tracé ; les non-participants n'apparaissent pas.
        const reponse = JSON.stringify(body);
        for (const entry of body.duel.opponentLineup) {
          expect(Object.keys(entry)).to.have.members([
            "player",
            "alias",
            "confirmed",
          ]);
        }
        for (const absent of [chloe, dan]) {
          expect(reponse).not.to.contain(absent.id);
        }
        expect(reponse).not.to.contain("coordinates");
      });

      visiter(bob, "/amis?onglet=equipes&section=duels");
      cy.contains(".sq-duel-card", `Contre ${BRAVO}`)
        .find(".sq-duel-badge")
        .should("have.text", "En cours");
      ouvrirDuel(BRAVO);
      cy.contains("h4", "Score provisoire").should("be.visible");
      cy.get(".sq-duel-score.is-mine dd").should("have.text", "4,0 km");
      cy.get(".sq-duel-score:not(.is-mine) dd").should("have.text", "2,5 km");
      cy.get(".sq-duel-contribution strong").should("have.text", "0,0 km");
      cy.get('[aria-label="Participants de ton équipe"] > li').should(
        ($lignes) => {
          expect($lignes).to.have.length(2);
          expect($lignes.text())
            .to.contain(bob.username)
            .and.contain(alice.username)
            .and.not.contain(dan.username);
        },
      );
      actionDuDuel("Modifier la sélection").should("not.exist");
      actionDuDuel("Annuler le duel").should("not.exist");

      visiter(hugo, "/amis?onglet=equipes");
      ouvrirDuel(ALPHA);
      cy.get(".sq-duel-score.is-mine dd").should("have.text", "2,5 km");
      cy.get(".sq-duel-score:not(.is-mine) dd").should("have.text", "4,0 km");
    });

    it("le capitaine modifie le nom et la photo séparément ; le blocage masque la fiche et sa photo", () => {
      const nouveauNom = `Relais ${RUN}`;
      const photo = 'input[aria-label="Choisir une photo d’équipe"]';
      const modifier = 'button[aria-label="Modifier le profil de l’équipe"]';
      cy.intercept("PUT", "**/api/teams/me/name").as("renommerEquipe");
      visiter(bob, "/amis?onglet=equipes");
      cy.get(modifier).click();
      champ("Nom de l’équipe").clear().type(nouveauNom);
      cy.contains("button", "Enregistrer le nom").click();
      cy.wait("@renommerEquipe").its("response.statusCode").should("eq", 200);
      cy.contains('[role="status"]', "Nom de l’équipe mis à jour.").should(
        "be.visible",
      );
      champ("Nom de l’équipe").should("be.disabled");
      cy.contains("button", "Ajouter une photo").should("be.enabled");
      cy.get(photo).selectFile("public/favicon.png", { force: true });
      cy.contains('[role="status"]', "Photo de l’équipe mise à jour.").should(
        "be.visible",
      );
      cy.contains("button", "Retirer la photo").should("be.disabled");
      cy.contains("ion-modal ion-button", "Fermer").click();
      cy.get("ion-modal:visible").should("not.exist");

      cy.contains("a", nouveauNom)
        .invoke("attr", "href")
        .then((chemin) => {
          expect(chemin).to.match(/^\/equipes\/[\w-]+$/);
          const route = `/teams/${chemin!.split("/").pop()}`;
          cy.contains("a", nouveauNom).click();
          cy.contains(".sq-team-profile-card h1", nouveauNom).should(
            "be.visible",
          );
          cy.get(".sq-team-profile-card img").should(($image) => {
            expect(
              ($image[0] as HTMLImageElement).naturalWidth,
            ).to.be.greaterThan(0);
          });
          appeler(dan, "GET", route).then(({ status, body }) => {
            expect(status).to.eq(200);
            expect(body.team).to.have.keys(
              "id",
              "name",
              "avatarUrl",
              "createdAt",
              "memberCount",
              "sport",
              "points",
              "rank",
              "hasOpenDuel",
            );
          });
          visiter(dan, "/amis?onglet=equipes");
          cy.contains(".sq-team-fact", "Tu es membre").should("be.visible");
          cy.get(modifier).should("not.exist");
          appeler(dan, "PUT", "/teams/me/name", { name: ALPHA })
            .its("status")
            .should("eq", 403);

          appeler(hugo, "POST", `/players/${bob.id}/block`)
            .its("status")
            .should("eq", 204);
          visiter(hugo, chemin!);
          cy.contains('[role="alert"]', "Équipe introuvable.").should(
            "be.visible",
          );
          appeler(hugo, "GET", `${route}/avatar`)
            .its("status")
            .should("eq", 404);
        });
    });
  },
);
