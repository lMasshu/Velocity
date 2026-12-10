/*
 * Équipes et duels (#150), API simulée : chaque lecture de l'onglet Équipes répond à partir
 * d'un état que les écritures simulées modifient, comme le ferait l'API. Les parcours contre
 * l'API réelle, à plusieurs comptes, sont dans recette-equipes.cy.ts.
 *
 * Les compteurs de l'interface (« 3 membres », « 2 contre 2 ») contiennent une espace
 * insécable : cy.contains() la lit comme une espace ordinaire, `have.text` non.
 */

import {
  actionDuDuel,
  alerteOuverte,
  champ,
  menuOuvert,
  ongletEquipes,
  ouvrirSectionEquipe,
  REGLAGE_DES_SUITES,
} from "../support/equipes";

type Sport = "run" | "trail" | "bike";
type Role = "captain" | "member";
type CoteDuelId = "challenger" | "challenged";

interface Joueur {
  id: string;
  username: string;
  level: number;
  experience: number;
  createdAt: string;
  avatarUrl: null;
  practicedSport: null;
  accountVisibility: "public" | "private";
}

interface Membre {
  player: Joueur;
  role: Role;
  joinedAt: string;
  isMe: boolean;
}

interface MonEquipe {
  id: string;
  name: string;
  avatarUrl: null;
  createdAt: string;
  myRole: Role;
  nameEditableAt: null;
  avatarEditableAt: null;
  maxMembers: number;
  sport: { current: Sport; next: null };
  members: Membre[];
  points: number;
  rank: number | null;
  hasOpenDuel: boolean;
}

interface ResumeEquipe {
  id: string;
  name: string;
  avatarUrl: null;
  memberCount: number;
  sport: Sport;
}

interface LigneClassement {
  rank: number;
  isMe: boolean;
  player: Joueur;
  role: Role;
  distanceMeters: number;
  activityCount: number;
}

interface Classement {
  week: { start: string; end: string };
  sport: Sport;
  entries: LigneClassement[];
  unranked: { player: Joueur; role: Role }[];
}

interface InvitationRecue {
  id: string;
  createdAt: string;
  team: ResumeEquipe;
  inviter: Joueur;
}

interface InvitationEnvoyee {
  id: string;
  createdAt: string;
  player: Joueur;
}

interface CoteDuel {
  id: string;
  name: string;
  side: CoteDuelId;
  selectedCount: number;
  confirmedCount: number;
  distanceMeters: number | null;
}

interface AdversaireDuel {
  id: string;
  name: string;
  confirmedCount: number;
  distanceMeters: number | null;
}

interface MoiDansLeDuel {
  role: Role | null;
  selected: boolean;
  confirmed: boolean;
  contributionMeters: number | null;
}

interface Duel {
  id: string;
  status:
    | "proposed"
    | "preparing"
    | "active"
    | "syncing"
    | "closed"
    | "declined"
    | "cancelled";
  sport: Sport;
  participantCount: number;
  createdAt: string;
  pendingUntil: string | null;
  answeredAt: string | null;
  startsAt: string | null;
  competitionEndsAt: string | null;
  syncEndsAt: string | null;
  finishedAt: string | null;
  myTeam: CoteDuel;
  opponent: AdversaireDuel;
  me: MoiDansLeDuel;
  result:
    | { winnerTeamId: string; draw: false }
    | { winnerTeamId: null; draw: true }
    | null;
  lineup: { player: Joueur; confirmed: boolean }[] | null;
}

/** Ce que l'API simulée renvoie à l'instant de chaque lecture. */
interface Etat {
  equipe: MonEquipe | null;
  invitationsRecues: InvitationRecue[];
  invitationsEnvoyees: InvitationEnvoyee[];
  classement: Classement;
  duels: Duel[];
}

const MAINTENANT = Date.now();
const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
const JOUR = 24 * HEURE;

/** Instant relatif au lancement du spec : les échéances simulées restent à venir. */
function instant(decalage: number): string {
  return new Date(MAINTENANT + decalage).toISOString();
}

/** Semaine UTC en cours, du lundi 00:00 au lundi suivant, comme le classement de l'API. */
function semaineUtc(): Classement["week"] {
  const debut = new Date(MAINTENANT);
  debut.setUTCHours(0, 0, 0, 0);
  debut.setUTCDate(debut.getUTCDate() - ((debut.getUTCDay() + 6) % 7));
  return {
    start: debut.toISOString(),
    end: new Date(debut.getTime() + 7 * JOUR).toISOString(),
  };
}

function joueur(
  id: string,
  username: string,
  accountVisibility: Joueur["accountVisibility"] = "public",
): Joueur {
  return {
    id,
    username,
    level: 4,
    experience: 3200,
    createdAt: "2026-10-01T08:00:00.000Z",
    avatarUrl: null,
    practicedSport: null,
    accountVisibility,
  };
}

// Le joueur connecté : même identifiant et même pseudo que la fixture ux-player.json.
const MOI: Joueur = {
  ...joueur("ux-player", "Audit"),
  level: 1,
  experience: 42,
};
const LEA = joueur("1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71", "Lea");
const ZOE = joueur(
  "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  "Zoe_Trail",
  "private",
);
const SAM = joueur("e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8", "Sam");
const HUGO = joueur("5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d", "Hugo");
// 40 caractères, la longueur maximale d'un pseudo : il ne doit pas élargir la page.
const PSEUDO_LONG = joueur(
  "d2c3b4a5-9e8f-4d7c-a6b5-4c3d2e1f0a9b",
  "Jean-Eudes_Alexandre.De_La_Tour_Auvergne",
);
const JOUEURS_INSCRITS = [LEA, ZOE, SAM, HUGO];

const FOULEES = {
  id: "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60",
  name: "Les Foulées",
};
const RAPIDES = {
  id: "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b",
  name: "Club des Rapides",
};
const ECLAIRS = {
  id: "3a4b5c6d-7e8f-4a0b-9c1d-2e3f4a5b6c7d",
  name: "Les Éclairs",
};
const COMETES = {
  id: "8e9f0a1b-2c3d-4e4f-9a5b-6c7d8e9f0a1b",
  name: "Les Comètes",
};
const BLEUS = {
  id: "4f5e6d7c-8b9a-4f0e-8d1c-2b3a4f5e6d7c",
  name: "Team Bleue",
};
const LENTS = { id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", name: "Les Lents" };

const RESUME_RAPIDES: ResumeEquipe = {
  ...RAPIDES,
  avatarUrl: null,
  memberCount: 2,
  sport: "bike",
};
const RESUME_FOULEES: ResumeEquipe = {
  ...FOULEES,
  avatarUrl: null,
  memberCount: 3,
  sport: "run",
};

const INVITATION_LEA = "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";
const INVITATION_RAPIDES = "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e";
const INVITATION_FOULEES = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const DUEL = "7c6b5a49-3e2d-4c1b-8a9f-0e1d2c3b4a59";
const DUEL_SOLO = "1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b";
const DUEL_SYNCHRO = "6a5b4c3d-2e1f-4a0b-9c8d-7e6f5a4b3c2d";
const DUEL_EGALITE = "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e";
const DUEL_GAGNE = "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
const DUEL_REFUSE = "8d9e0f1a-2b3c-4d4e-9f5a-6b7c8d9e0f1a";

/** Corps du limiteur de débit : en anglais, l'écran affiche son propre texte. */
const LIMITEUR = {
  statusCode: 429,
  error: "Too Many Requests",
  message: "Rate limit exceeded, retry in 1 hour",
};
const TEXTE_LIMITEUR = "Trop de demandes en peu de temps. Réessaie plus tard.";

function membre(player: Joueur, role: Role = "member"): Membre {
  return {
    player,
    role,
    joinedAt: instant(-10 * JOUR),
    isMe: player.id === MOI.id,
  };
}

/** Les Foulées, vues par le joueur connecté : capitaine en tête, puis par pseudo. */
function equipeFoulees(
  myRole: Role,
  members: Membre[],
  sport: Sport = "run",
): MonEquipe {
  return {
    ...FOULEES,
    avatarUrl: null,
    createdAt: instant(-10 * JOUR),
    myRole,
    nameEditableAt: null,
    avatarEditableAt: null,
    maxMembers: 20,
    sport: { current: sport, next: null },
    members,
    points: 0,
    rank: 1,
    hasOpenDuel: false,
  };
}

function ligne(
  player: Joueur,
  rank: number,
  distanceMeters: number,
  activityCount: number,
  role: Role = "member",
): LigneClassement {
  return {
    rank,
    isMe: player.id === MOI.id,
    player,
    role,
    distanceMeters,
    activityCount,
  };
}

function classement(
  entries: LigneClassement[],
  unranked: Classement["unranked"] = [],
  sport: Sport = "run",
): Classement {
  return { week: semaineUtc(), sport, entries, unranked };
}

/** Côté de mon équipe dans un duel. */
function cote(
  side: CoteDuelId,
  selectedCount = 0,
  confirmedCount = 0,
  distanceMeters: number | null = null,
): CoteDuel {
  return { ...FOULEES, side, selectedCount, confirmedCount, distanceMeters };
}

function adversaire(
  equipe: { id: string; name: string },
  confirmedCount = 0,
  distanceMeters: number | null = null,
): AdversaireDuel {
  return { ...equipe, confirmedCount, distanceMeters };
}

function moi(
  role: Role | null,
  champs: Partial<MoiDansLeDuel> = {},
): MoiDansLeDuel {
  return {
    role,
    selected: false,
    confirmed: false,
    contributionMeters: null,
    ...champs,
  };
}

/** Duel proposé il y a une heure, en 2 contre 2 et en course, sauf mention contraire. */
function duel(champs: Partial<Duel> & Pick<Duel, "id" | "opponent">): Duel {
  return {
    status: "proposed",
    sport: "run",
    participantCount: 2,
    createdAt: instant(-HEURE),
    pendingUntil: instant(47 * HEURE),
    answeredAt: null,
    startsAt: null,
    competitionEndsAt: null,
    syncEndsAt: null,
    finishedAt: null,
    myTeam: cote("challenger"),
    me: moi("captain"),
    result: null,
    lineup: [],
    ...champs,
  };
}

/** Dates d'un duel commencé à `debut` : 7 jours de compétition, puis 24 h de synchronisation. */
function bornes(debut: number) {
  return {
    pendingUntil: null,
    startsAt: instant(debut),
    competitionEndsAt: instant(debut + 7 * JOUR),
    syncEndsAt: instant(debut + 8 * JOUR),
  };
}

function etatSansEquipe(): Etat {
  return {
    equipe: null,
    invitationsRecues: [],
    invitationsEnvoyees: [],
    classement: classement([]),
    duels: [],
  };
}

/** Lectures de l'onglet Équipes, servies à partir de l'état au moment de chaque requête. */
function simulerOngletEquipes(etat: Etat) {
  cy.intercept({ method: "GET", pathname: "/api/teams/me" }, (req) =>
    req.reply({ team: etat.equipe }),
  );
  cy.intercept({ method: "GET", pathname: "/api/teams/invitations" }, (req) =>
    req.reply({ invitations: etat.invitationsRecues }),
  );
  cy.intercept(
    { method: "GET", pathname: "/api/teams/me/invitations" },
    (req) => req.reply({ invitations: etat.invitationsEnvoyees }),
  );
  cy.intercept(
    { method: "GET", pathname: "/api/teams/me/leaderboard" },
    (req) => req.reply(etat.classement),
  );
  // Classement général des équipes (#199) : aucune équipe n'a encore marqué de point.
  cy.intercept(
    { method: "GET", pathname: "/api/teams/leaderboard" },
    { teams: [], me: null },
  );
  // La liste des duels ne transmet jamais la sélection (`lineup`), réservée au détail.
  cy.intercept({ method: "GET", pathname: "/api/duels" }, (req) =>
    req.reply({
      duels: etat.duels.map((item) => Cypress._.omit(item, "lineup")),
    }),
  );
  cy.intercept({ method: "GET", pathname: "/api/duels/*" }, (req) => {
    const trouve = etat.duels.find((item) =>
      req.url.endsWith(`/api/duels/${item.id}`),
    );
    if (trouve) req.reply({ duel: trouve });
    else req.reply(404, { error: "Duel introuvable." });
  });
}

function visit(path: string) {
  cy.visit(path, {
    onBeforeLoad: (win) =>
      win.localStorage.setItem("stride_session_token", "fixture"),
  });
}

function boutonRetour(libelle: string) {
  return cy
    .get("ion-router-outlet .ion-page:not(.ion-page-hidden)")
    .find(`button[aria-label="${libelle}"]:visible`)
    .should("have.length", 1);
}

/** Ni la page ni le contenu défilant de l'écran affiché ne débordent en largeur. */
function verifierSansDefilementHorizontal() {
  cy.document().should((doc) => {
    const { scrollWidth, clientWidth } = doc.documentElement;
    expect(scrollWidth, "largeur de la page").to.be.at.most(clientWidth);
  });
  cy.get("ion-content:visible")
    .should("have.length", 1)
    .shadow()
    .find(".inner-scroll")
    .should(($defilement) => {
      const { scrollWidth, clientWidth } = $defilement[0];
      expect(scrollWidth, "largeur du contenu").to.be.at.most(clientWidth);
    });
}

describe("Équipes et duels (API simulée)", REGLAGE_DES_SUITES, () => {
  beforeEach(() => {
    cy.viewport(390, 844);
    cy.intercept("GET", "**/api/players/me", { fixture: "ux-player.json" });
    cy.intercept("GET", "**/api/quests/today", { quest: null });
    cy.intercept("GET", "**/api/notifications*", {
      notifications: [],
      unreadCount: 0,
    });
    cy.intercept("GET", "**/api/messages/unread-count", { unreadCount: 0 });
    cy.intercept("GET", "**/api/friends", { friends: [] });
    cy.intercept("GET", "**/api/friends/suggestions", {
      suggestions: [],
      hasGpsActivity: true,
    });
    cy.intercept("GET", "**/api/friends/activities*", { activities: [] });
    cy.intercept("GET", "**/api/friends/leaderboard*", { leaderboard: [] });
    // Recherche de joueurs par pseudo ; la liste des membres de la communauté reste vide.
    cy.intercept({ method: "GET", pathname: "/api/players" }, (req) => {
      const recherche = String(req.query.q ?? "")
        .trim()
        .toLowerCase();
      const trouves =
        recherche === ""
          ? []
          : JOUEURS_INSCRITS.filter((player) =>
              player.username.toLowerCase().includes(recherche),
            );
      req.reply({
        players: trouves.map((player) => ({ ...player, following: false })),
      });
    });
  });

  it("distingue une panne d’un onglet vide, valide le nom, crée l’équipe et gère ses invitations", () => {
    const etat = etatSansEquipe();
    simulerOngletEquipes(etat);
    // Le premier GET peut être annulé en développement par StrictMode.
    let equipeEnPanne = true;
    cy.intercept({ method: "GET", pathname: "/api/teams/me" }, (req) => {
      if (equipeEnPanne) req.reply(503, { error: "Service Unavailable" });
    });

    let creations = 0;
    cy.intercept({ method: "POST", pathname: "/api/teams" }, (req) => {
      creations += 1;
      // Le nom part sans ses espaces de début et de fin.
      expect(req.body).to.deep.equal({ name: "Les Foulées", sport: "trail" });
      if (creations === 1) {
        req.reply(429, LIMITEUR);
        return;
      }
      etat.equipe = equipeFoulees("captain", [membre(MOI, "captain")], "trail");
      etat.classement = classement(
        [ligne(MOI, 1, 0, 0, "captain")],
        [],
        "trail",
      );
      req.reply(201, { team: etat.equipe });
    });

    cy.intercept(
      { method: "POST", pathname: "/api/teams/me/invitations" },
      (req) => {
        if (req.body.playerId === ZOE.id) {
          req.reply(403, {
            code: "PRIVATE_ACCOUNT",
            error:
              "Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.",
          });
          return;
        }
        expect(req.body).to.deep.equal({ playerId: LEA.id });
        const invitation = {
          id: INVITATION_LEA,
          createdAt: instant(0),
          player: LEA,
        };
        etat.invitationsEnvoyees = [invitation];
        req.reply(201, { invitation });
      },
    );
    cy.intercept(
      {
        method: "DELETE",
        pathname: `/api/teams/me/invitations/${INVITATION_LEA}`,
      },
      (req) => {
        etat.invitationsEnvoyees = [];
        req.reply(204);
      },
    ).as("annulationInvitation");

    visit("/amis?onglet=equipes");
    cy.get("#friends-tab-teams").should("have.attr", "aria-selected", "true");
    ongletEquipes()
      .contains('[role="alert"]', "Impossible de charger ton équipe.")
      .contains("button", "Réessayer")
      .then(() => {
        equipeEnPanne = false;
      })
      .click();

    ongletEquipes()
      .contains("Aucune invitation pour le moment.")
      .should("be.visible");
    ongletEquipes().contains("Créer une équipe").should("be.visible");

    // Nom trop court une fois les espaces retirés : refusé avant tout envoi.
    champ("Nom de l’équipe").type("  Lé  ");
    cy.contains("button", "Créer l’équipe").click();
    cy.contains(
      '[role="alert"]',
      "Le nom doit contenir de 3 à 40 caractères.",
    ).should("be.visible");
    champ("Nom de l’équipe")
      .should("have.attr", "aria-invalid", "true")
      .and("have.focus");
    cy.then(() => expect(creations, "créations envoyées").to.equal(0));

    champ("Nom de l’équipe").clear().type("  Les Foulées ");
    cy.get('[role="radiogroup"][aria-label="Sport de la semaine"]')
      .contains('[role="radio"]', "Trail")
      .click()
      .should("have.attr", "aria-checked", "true");
    cy.contains("button", "Créer l’équipe").click();
    cy.contains('[role="alert"]', TEXTE_LIMITEUR).should("be.visible");
    cy.contains("button", "Créer l’équipe").click();

    // Le bouton utilisé a disparu : le focus passe à l'annonce.
    cy.focused()
      .should("have.class", "sq-teams-notice")
      .and("contain.text", "Tu as créé l’équipe Les Foulées");
    cy.contains(
      ".sq-teams-notice",
      "Tu as créé l’équipe Les Foulées : tu en es le capitaine.",
    );
    cy.contains("h2", "Mon équipe Les Foulées").should("be.visible");
    ongletEquipes().within(() => {
      cy.contains(".sq-team-fact", "Tu es capitaine").should("be.visible");
      cy.contains(".sq-team-fact", /^1 membre$/).should("be.visible");
      cy.get(".sq-team-sport-value").should("have.text", "Trail");
      cy.contains("Distance des sorties de trail de cette semaine").should(
        "be.visible",
      );
      cy.contains("Tu es seul dans le classement pour le moment.").should(
        "be.visible",
      );
    });
    ouvrirSectionEquipe("Duels");
    cy.contains("Aucun duel pour le moment.").should("be.visible");
    cy.contains("Défie une autre équipe avec « Proposer un duel »").should(
      "be.visible",
    );
    ouvrirSectionEquipe("Membres");
    cy.contains("Aucune invitation en attente.").should("be.visible");

    champ("Rechercher un joueur à inviter").type("Lea");
    cy.get('[aria-label="Joueurs trouvés"] > li').should("have.length", 1);
    cy.get('button[aria-label="Inviter Lea"]').click();
    // Même bouton avant et après l'envoi : il garde le focus et devient inactif.
    cy.get('button[aria-label="Invitation envoyée à Lea"]')
      .should("have.attr", "aria-disabled", "true")
      .and("have.focus");
    cy.contains('[role="status"]', "Invitation envoyée à Lea.").should(
      "be.visible",
    );
    cy.get('[aria-label="Invitations en attente"] > li')
      .should("have.length", 1)
      .and("contain.text", "Lea");

    champ("Rechercher un joueur à inviter").clear().type("zoe");
    cy.contains('[aria-label="Joueurs trouvés"] > li', ZOE.username).should(
      "contain.text",
      "compte privé",
    );
    cy.get(`button[aria-label="Inviter ${ZOE.username}"]`).click();
    cy.contains(
      '[role="alert"]',
      "Ce compte est privé : seuls ses amis réciproques peuvent l’inviter.",
    ).should("be.visible");
    cy.get('[aria-label="Invitations en attente"] > li').should(
      "have.length",
      1,
    );

    cy.get('button[aria-label="Annuler l’invitation envoyée à Lea"]').click();
    cy.wait("@annulationInvitation");
    cy.contains('[role="status"]', "Invitation envoyée à Lea annulée.").should(
      "be.visible",
    );
    cy.contains("Aucune invitation en attente.").should("be.visible");
  });

  it("répond aux invitations, lit le classement avec une distance privée et quitte l’équipe sur écran étroit", () => {
    cy.viewport(320, 720);
    const etat = etatSansEquipe();
    etat.invitationsRecues = [
      {
        id: INVITATION_RAPIDES,
        createdAt: instant(-2 * HEURE),
        team: RESUME_RAPIDES,
        inviter: HUGO,
      },
      {
        id: INVITATION_FOULEES,
        createdAt: instant(-HEURE),
        team: RESUME_FOULEES,
        inviter: LEA,
      },
    ];
    simulerOngletEquipes(etat);
    cy.intercept(
      {
        method: "POST",
        pathname: `/api/teams/invitations/${INVITATION_RAPIDES}/decline`,
      },
      (req) => {
        etat.invitationsRecues = etat.invitationsRecues.filter(
          (invitation) => invitation.id !== INVITATION_RAPIDES,
        );
        req.reply(204);
      },
    ).as("refus");
    cy.intercept(
      {
        method: "POST",
        pathname: `/api/teams/invitations/${INVITATION_FOULEES}/accept`,
      },
      (req) => {
        // Accepter annule les autres invitations en attente.
        etat.invitationsRecues = [];
        etat.equipe = equipeFoulees("member", [
          membre(LEA, "captain"),
          membre(MOI),
          membre(PSEUDO_LONG),
          membre(ZOE),
        ]);
        etat.classement = classement(
          [
            ligne(LEA, 1, 12400, 2, "captain"),
            ligne(MOI, 2, 5000, 1),
            ligne(PSEUDO_LONG, 3, 0, 0),
          ],
          [{ player: ZOE, role: "member" }],
        );
        req.reply({ team: etat.equipe });
      },
    ).as("adhesion");
    cy.intercept("GET", `**/api/friends/${ZOE.id}`, {
      player: ZOE,
      following: false,
      followsMe: false,
      restricted: true,
    });
    cy.intercept("GET", `**/api/friends/${ZOE.id}/achievements`, {
      statusCode: 403,
      body: { error: "Trophées réservés aux amis." },
    });
    cy.intercept(
      { method: "DELETE", pathname: "/api/teams/me/membership" },
      (req) => {
        etat.equipe = null;
        req.reply(204);
      },
    ).as("depart");

    visit("/amis?onglet=equipes");
    cy.get('[aria-label="Invitations reçues"] > li').should("have.length", 2);
    cy.contains(
      '[aria-label="Invitations reçues"] > li',
      "Club des Rapides",
    ).should("contain.text", "Invitation de Hugo");
    cy.contains(
      '[aria-label="Invitations reçues"] > li',
      "Club des Rapides",
    ).contains("2 membres · Vélo cette semaine");

    cy.get(
      'button[aria-label="Refuser l’invitation de l’équipe Club des Rapides"]',
    ).click();
    cy.wait("@refus");
    cy.contains(
      '[role="status"]',
      "Invitation de l’équipe Club des Rapides refusée.",
    ).should("be.visible");
    cy.get('[aria-label="Invitations reçues"] > li').should("have.length", 1);

    cy.get(
      'button[aria-label="Accepter l’invitation de l’équipe Les Foulées"]',
    ).click();
    cy.wait("@adhesion");
    cy.focused().should("have.class", "sq-teams-notice");
    cy.contains(
      ".sq-teams-notice",
      "Tu as rejoint l’équipe Les Foulées.",
    ).should("be.visible");
    cy.contains(".sq-team-fact", "Tu es membre").should("be.visible");
    cy.contains(".sq-team-fact", "4 membres").should("be.visible");

    // Classement : rang partagé à distance égale, compte privé sans rang ni distance.
    cy.get(".sq-team-period")
      .invoke("text")
      .should("match", /^Du .+ au .+ \(heure locale\)\.$/);
    cy.get('[aria-label="Classement de la semaine"] > li').should(($lignes) => {
      expect($lignes).to.have.length(3);
      expect($lignes.eq(0).text())
        .to.contain("Rang 1")
        .and.contain("Lea")
        .and.contain("Capitaine")
        .and.contain("12,4 km")
        .and.match(/2\ssorties/);
      expect($lignes.eq(1)).to.have.class("is-me");
      expect($lignes.eq(1).text())
        .to.contain("Rang 2")
        .and.contain("(toi)")
        .and.contain("5,0 km")
        .and.match(/1\ssortie/);
      expect($lignes.eq(2).text())
        .to.contain("0,0 km")
        .and.match(/0\ssortie/);
    });
    cy.contains(
      "Ces comptes privés ne montrent leur distance qu’à leurs amis réciproques : ils ne sont pas classés.",
    ).should("be.visible");
    cy.get('[aria-label="Distances privées"] > li').should(($lignes) => {
      expect($lignes).to.have.length(1);
      expect($lignes.text())
        .to.contain(ZOE.username)
        .and.contain("Distance privée")
        .and.not.contain("km");
    });

    // Membre simple : ni gestion des membres, ni invitations, ni proposition de duel.
    ouvrirSectionEquipe("Membres");
    cy.get('[aria-label="Membres de l’équipe"] > li').should(($membres) => {
      expect($membres).to.have.length(4);
      expect($membres.eq(0).text()).to.contain("Lea").and.contain("Capitaine");
      expect($membres.eq(1).text()).to.contain("(toi)");
    });
    cy.get('button[aria-label^="Gérer"]').should("not.exist");
    ongletEquipes().contains("Inviter des joueurs").should("not.exist");
    ouvrirSectionEquipe("Duels");
    ongletEquipes().contains("button", "Proposer un duel").should("not.exist");
    ongletEquipes()
      .contains("Ton capitaine peut défier une autre équipe")
      .should("be.visible");
    verifierSansDefilementHorizontal();

    // Profil d'un coéquipier : son bouton de retour ramène à l'onglet Équipes.
    ouvrirSectionEquipe("Classement");
    cy.get('[aria-label="Distances privées"]')
      .find(`a[aria-label="Voir le profil de ${ZOE.username}"]`)
      .click();
    cy.location("pathname").should("eq", `/amis/${ZOE.id}`);
    cy.location("search").should("eq", "?retour=equipe");
    cy.contains("h1", ZOE.username).should("be.visible");
    boutonRetour("Retour aux équipes")
      .should("contain.text", "Équipes")
      .click();
    cy.location("pathname").should("eq", "/amis");
    cy.location("search").should("eq", "?onglet=equipes");
    cy.get("#friends-tab-teams").should("have.attr", "aria-selected", "true");
    cy.contains("h2", "Mon équipe Les Foulées").should("be.visible");

    ouvrirSectionEquipe("Membres");
    cy.contains("button", "Quitter l’équipe").click();
    alerteOuverte()
      .should("contain.text", "Quitter l’équipe Les Foulées ?")
      .and(
        "contain.text",
        "Pour revenir, il te faudra une nouvelle invitation.",
      )
      .contains("button", "Quitter")
      .click();
    cy.wait("@depart");
    cy.contains(
      ".sq-teams-notice",
      "Tu as quitté l’équipe Les Foulées.",
    ).should("be.visible");
    cy.focused().should("have.class", "sq-teams-notice");
    ongletEquipes()
      .contains("Aucune invitation pour le moment.")
      .should("be.visible");
    cy.contains("button", "Créer l’équipe").should("be.visible");
  });

  it("ouvre la fiche d’un adversaire et revient à la section Duels", () => {
    const etat = etatSansEquipe();
    etat.equipe = equipeFoulees("captain", [membre(MOI, "captain")]);
    simulerOngletEquipes(etat);
    cy.intercept(
      { method: "GET", pathname: "/api/teams" },
      {
        teams: [RESUME_RAPIDES],
        hasMore: false,
      },
    );
    cy.intercept("GET", `**/api/teams/${RAPIDES.id}`, {
      team: {
        ...RESUME_RAPIDES,
        createdAt: instant(-10 * JOUR),
        points: 0,
        rank: 1,
        hasOpenDuel: false,
      },
    });

    cy.viewport(390, 844);
    visit("/amis?onglet=equipes&section=duels");
    cy.get('button[aria-label="Modifier le profil de l’équipe"]').click();
    cy.contains("ion-modal ion-title", "Modifier l’équipe").should(
      "be.visible",
    );
    champ("Nom de l’équipe").should("be.visible");
    cy.contains("ion-modal ion-button", "Fermer").click();
    cy.get("ion-modal:visible").should("not.exist");
    cy.contains("button", "Proposer un duel").click();
    cy.get(`a[href="/equipes/${RAPIDES.id}"]`).click();
    cy.contains(".sq-team-profile-card h1", RAPIDES.name).should("be.visible");
    cy.contains(".sq-team-profile-card", "2 membres").should("be.visible");
    cy.get("ion-tab-bar").should("not.be.visible");
    verifierSansDefilementHorizontal();
    cy.viewport(1280, 900);
    cy.get(".sq-team-profile-card").should("be.visible");
    verifierSansDefilementHorizontal();
    cy.get('button[aria-label="Retour aux équipes"]').click();
    cy.location("search").should("eq", "?onglet=equipes&section=duels");
    cy.contains('[role="tab"][aria-selected="true"]', "Duels").should(
      "be.visible",
    );
  });

  it("propose un duel à une équipe trouvée par son nom, puis transmet le rôle de capitaine", () => {
    const etat = etatSansEquipe();
    etat.equipe = equipeFoulees("captain", [
      membre(MOI, "captain"),
      membre(LEA),
      membre(SAM),
    ]);
    etat.classement = classement([
      ligne(MOI, 1, 8000, 1, "captain"),
      ligne(LEA, 2, 0, 0),
      ligne(SAM, 2, 0, 0),
    ]);
    simulerOngletEquipes(etat);
    cy.intercept({ method: "GET", pathname: "/api/teams" }, (req) => {
      const recherche = String(req.query.search ?? "").toLowerCase();
      req.reply({
        teams: [RESUME_RAPIDES].filter((team) =>
          team.name.toLowerCase().includes(recherche),
        ),
      });
    }).as("rechercheAdversaires");

    let propositions = 0;
    cy.intercept({ method: "POST", pathname: "/api/duels" }, (req) => {
      propositions += 1;
      expect(req.body).to.deep.equal({
        opponentTeamId: RAPIDES.id,
        sport: "run",
        participantCount: 2,
      });
      if (propositions === 1) {
        req.reply(429, LIMITEUR);
        return;
      }
      const propose = duel({ id: DUEL, opponent: adversaire(RAPIDES) });
      etat.duels = [propose];
      req.reply(201, { duel: propose });
    });
    cy.intercept(
      { method: "PUT", pathname: "/api/teams/me/captain" },
      (req) => {
        expect(req.body).to.deep.equal({ playerId: LEA.id });
        etat.equipe = equipeFoulees("member", [
          membre(LEA, "captain"),
          membre(MOI),
          membre(SAM),
        ]);
        req.reply(204);
      },
    ).as("transmission");

    visit("/amis?onglet=equipes");
    cy.viewport(1280, 900);
    cy.get(".sq-team-section-panel:visible")
      .should("have.length", 1)
      .and("contain.text", "Classement hebdomadaire");
    ouvrirSectionEquipe("Duels");
    ongletEquipes().contains("Aucun duel pour le moment.").should("be.visible");
    cy.viewport(390, 844);
    cy.get(".sq-team-section-panel:visible")
      .should("have.length", 1)
      .and("contain.text", "Duels");
    verifierSansDefilementHorizontal();
    cy.contains("button", "Proposer un duel")
      .should("have.attr", "aria-expanded", "false")
      .click()
      .should("have.attr", "aria-expanded", "true");

    cy.get('button[aria-label="Choisir l’équipe Club des Rapides"]').should(
      "be.visible",
    );
    cy.wait("@rechercheAdversaires")
      .its("request.query")
      .should("deep.equal", {});
    champ("Trier par").select("members");
    cy.wait("@rechercheAdversaires")
      .its("request.query")
      .should("deep.equal", { sort: "members" });
    champ("Rechercher l’équipe adverse").type("Zz");
    cy.contains(
      '[role="status"]',
      "Aucune équipe ne correspond à « Zz ».",
    ).should("be.visible");
    champ("Rechercher l’équipe adverse").clear().type("rapides");
    cy.get('button[aria-label="Choisir l’équipe Club des Rapides"]').click();
    // Le bouton « Choisir » a disparu avec les résultats : le focus passe à l'équipe choisie.
    cy.get('[role="group"][aria-label="Équipe adverse"]')
      .should("have.focus")
      .and("contain.text", "Club des Rapides");
    cy.contains(
      '[role="group"][aria-label="Équipe adverse"]',
      "2 membres · Vélo cette semaine",
    );

    // Sport de l'équipe par défaut ; au plus le plus petit effectif des deux équipes.
    cy.get('[role="radiogroup"][aria-label="Sport du duel"]')
      .contains('[role="radio"]', "Course")
      .should("have.attr", "aria-checked", "true");
    champ("Participants par équipe").find("option").should("have.length", 2);
    champ("Participants par équipe").select("2").should("have.value", "2");

    cy.contains("button", "Proposer le duel").click();
    cy.contains('[role="alert"]', TEXTE_LIMITEUR).should("be.visible");
    cy.contains("button", "Proposer le duel").click();
    cy.contains(
      '[role="status"]',
      /^Duel proposé à l’équipe Club des Rapides\. Son capitaine a jusqu’au .+ pour répondre\.$/,
    ).should("be.visible");
    cy.contains("button", "Proposer un duel")
      .should("have.focus")
      .and("have.attr", "aria-expanded", "false");
    cy.contains(".sq-duel-card", "Contre Club des Rapides").within(() => {
      cy.get(".sq-duel-badge").should("have.text", "Proposé");
      cy.contains("Course · 2 contre 2").should("be.visible");
      cy.contains("Réponse attendue avant le").should("be.visible");
    });

    ouvrirSectionEquipe("Membres");
    cy.get('button[aria-label="Gérer Lea"]').click();
    menuOuvert().contains("button", "Transmettre le rôle de capitaine").click();
    alerteOuverte()
      .should("contain.text", "Transmettre le rôle à Lea ?")
      .contains("button", "Transmettre")
      .click();
    cy.wait("@transmission");
    cy.contains('[role="status"]', "Lea est maintenant capitaine.").should(
      "be.visible",
    );
    cy.contains(".sq-team-fact", "Tu es membre").should("be.visible");
    cy.get('[aria-label="Membres de l’équipe"] > li')
      .first()
      .should("contain.text", "Lea")
      .and("contain.text", "Capitaine");
    cy.get('button[aria-label^="Gérer"]').should("not.exist");
    ongletEquipes().contains("button", "Proposer un duel").should("not.exist");
    ongletEquipes().contains("Inviter des joueurs").should("not.exist");
  });

  it("accepte un duel après un échec, sélectionne les participants et confirme ma participation", () => {
    const etat = etatSansEquipe();
    etat.equipe = equipeFoulees("captain", [
      membre(MOI, "captain"),
      membre(LEA),
      membre(SAM),
    ]);
    etat.classement = classement([
      ligne(MOI, 1, 8000, 1, "captain"),
      ligne(LEA, 2, 3000, 1),
      ligne(SAM, 3, 0, 0),
    ]);
    etat.duels = [
      duel({
        id: DUEL,
        opponent: adversaire(RAPIDES),
        myTeam: cote("challenged"),
        createdAt: instant(-2 * HEURE),
        pendingUntil: instant(46 * HEURE),
      }),
    ];
    simulerOngletEquipes(etat);

    let reponses = 0;
    cy.intercept(
      { method: "PUT", pathname: `/api/duels/${DUEL}/answer` },
      (req) => {
        reponses += 1;
        expect(req.body).to.deep.equal({ accept: true });
        if (reponses === 1) {
          req.reply(500, { error: "Internal Server Error" });
          return;
        }
        const accepte: Duel = {
          ...etat.duels[0],
          status: "preparing",
          answeredAt: instant(0),
          pendingUntil: instant(72 * HEURE),
        };
        etat.duels = [accepte];
        req.reply({ duel: accepte });
      },
    );
    cy.intercept(
      { method: "PUT", pathname: `/api/duels/${DUEL}/selection` },
      (req) => {
        // La sélection complète de mon côté, dans l'ordre des membres : capitaine en tête.
        expect(req.body).to.deep.equal({ playerIds: [MOI.id, LEA.id] });
        const selection: Duel = {
          ...etat.duels[0],
          myTeam: cote("challenged", 2, 0),
          me: moi("captain", { selected: true }),
          lineup: [
            { player: MOI, confirmed: false },
            { player: LEA, confirmed: false },
          ],
        };
        etat.duels = [selection];
        req.reply({ duel: selection });
      },
    );
    cy.intercept(
      { method: "PUT", pathname: `/api/duels/${DUEL}/confirmation` },
      (req) => {
        // Requête sans corps : un Content-Type JSON ferait refuser le corps vide par Fastify.
        expect(req.headers).not.to.have.property("content-type");
        const confirme: Duel = {
          ...etat.duels[0],
          myTeam: cote("challenged", 2, 1),
          me: moi("captain", { selected: true, confirmed: true }),
          lineup: [
            { player: MOI, confirmed: true },
            { player: LEA, confirmed: false },
          ],
        };
        etat.duels = [confirme];
        req.reply({ duel: confirme });
      },
    ).as("confirmation");

    visit("/amis?onglet=equipes&section=duels");
    cy.contains(".sq-duel-card", "Contre Club des Rapides").within(() => {
      cy.get(".sq-duel-badge").should("have.text", "Proposé");
      cy.contains("À toi de répondre.").should("be.visible");
    });
    cy.get('button[aria-label="Voir le duel contre Club des Rapides"]').click();
    cy.focused().should("have.class", "sq-duel-detail");
    cy.contains("h3", "Duel contre Club des Rapides").should("be.visible");
    cy.contains(
      "L’équipe Club des Rapides défie ton équipe : à toi d’accepter ou de refuser le duel.",
    ).should("be.visible");

    // Le refus demande une confirmation : « Retour » n'envoie rien.
    actionDuDuel("Refuser le duel").click();
    alerteOuverte()
      .should("contain.text", "Refuser le duel contre Club des Rapides ?")
      .contains("button", "Retour")
      .click();
    cy.get("ion-alert:visible").should("not.exist");
    cy.then(() => expect(reponses, "réponses envoyées").to.equal(0));

    actionDuDuel("Accepter le duel").click();
    cy.contains(
      '[role="alert"]',
      "Impossible d’accepter le duel. Réessaie.",
    ).should("be.visible");
    actionDuDuel("Accepter le duel").click();
    cy.contains(
      '[role="status"]',
      /^Duel accepté : chaque équipe a jusqu’au .+ pour sélectionner et confirmer ses participants\.$/,
    ).should("be.visible");
    cy.get(".sq-duel-detail .sq-duel-badge").should(
      "have.text",
      "En préparation",
    );
    cy.contains(
      '[aria-label="Équipes du duel"] > li',
      "Les Foulées 0 confirmé sur 2",
    );
    cy.contains(
      '[aria-label="Équipes du duel"] > li',
      "Club des Rapides 0 confirmé sur 2",
    );
    cy.contains("Aucun participant sélectionné pour le moment.").should(
      "be.visible",
    );

    actionDuDuel("Sélectionner les participants")
      .should("have.attr", "aria-expanded", "false")
      .click()
      .should("have.attr", "aria-expanded", "true");
    cy.get(".sq-duel-candidate")
      .should("have.length", 3)
      .first()
      .should("contain.text", "(toi)");
    cy.contains(".sq-duel-candidate", "Lea")
      .find('input[type="checkbox"]')
      .check();
    cy.contains(".sq-duel-candidate", "Audit")
      .find('input[type="checkbox"]')
      .check();
    // Sélection complète : un troisième joueur ne peut plus être coché.
    cy.contains(".sq-duel-candidate", "Sam")
      .find('input[type="checkbox"]')
      .should("be.disabled");
    cy.contains(".sq-duel-selection", "Sélection : 2 joueurs sur 2.").should(
      "be.visible",
    );
    cy.contains(
      ".sq-duel-selection button",
      "Enregistrer la sélection",
    ).click();
    cy.contains(
      '[role="status"]',
      "Sélection enregistrée : 2 joueurs sur 2.",
    ).should("be.visible");
    actionDuDuel("Modifier la sélection")
      .should("have.focus")
      .and("have.attr", "aria-expanded", "false");
    cy.get('[aria-label="Sélection de ton équipe"] > li').should(($lignes) => {
      expect($lignes).to.have.length(2);
      expect($lignes.eq(0).text())
        .to.contain("(toi)")
        .and.contain("Confirmation attendue");
      expect($lignes.eq(1).text())
        .to.contain("Lea")
        .and.contain("Confirmation attendue");
    });

    actionDuDuel("Confirmer ma participation").click();
    cy.focused().should("have.class", "sq-duel-confirm");
    cy.get(".sq-duel-confirm").within(() => {
      cy.contains("h4", "Confirmer ta participation").should("be.visible");
      cy.contains("7 jours de compétition").should("be.visible");
      cy.contains("Puis 24 h de synchronisation").should("be.visible");
      cy.contains(
        "Ta distance alimentera le total de ton équipe, visible par l’équipe adverse.",
      ).should("be.visible");
      cy.contains("Tu es le dernier participant attendu").should("not.exist");
      cy.contains("En un contre un").should("not.exist");
      cy.contains("button", "Je confirme ma participation").click();
    });
    cy.wait("@confirmation");
    cy.contains(
      '[role="status"]',
      "Participation confirmée. Le duel commencera quand chaque équipe comptera 2 participants confirmés.",
    ).should("be.visible");
    actionDuDuel("Retirer ma confirmation").should("have.focus");

    // Retour à la liste : le focus revient au bouton qui a ouvert le détail.
    cy.contains(".sq-duel-detail button", "Retour aux duels").click();
    cy.focused().should(
      "have.attr",
      "aria-label",
      "Voir le duel contre Club des Rapides",
    );
    cy.contains(".sq-duel-card", "Contre Club des Rapides")
      .should("contain.text", "En préparation")
      .and("contain.text", "Tu as confirmé ta participation.");

    // Les autres participants ont confirmé entre-temps : le duel a commencé.
    cy.then(() => {
      etat.duels = [
        {
          ...etat.duels[0],
          status: "active",
          ...bornes(-HEURE),
          myTeam: cote("challenged", 2, 2, 23750),
          opponent: adversaire(RAPIDES, 2, 19100),
          me: moi("captain", {
            selected: true,
            confirmed: true,
            contributionMeters: 12000,
          }),
          lineup: [
            { player: MOI, confirmed: true },
            { player: LEA, confirmed: true },
          ],
        },
      ];
    });
    cy.get('button[aria-label="Voir le duel contre Club des Rapides"]').click();
    cy.get(".sq-duel-detail .sq-duel-badge").should("have.text", "En cours");
    cy.contains("h4", "Score provisoire").should("be.visible");
    cy.get(".sq-duel-score.is-mine")
      .should("contain.text", "Ton équipe")
      .and("contain.text", "Les Foulées")
      .find("dd")
      .should("have.text", "23,8 km");
    cy.get(".sq-duel-score:not(.is-mine)")
      .should("contain.text", "Équipe adverse")
      .and("contain.text", "Club des Rapides")
      .find("dd")
      .should("have.text", "19,1 km");
    cy.get(".sq-duel-contribution strong").should("have.text", "12,0 km");
    cy.contains(".sq-duel-detail button", "Actualiser").should("be.visible");
    cy.get('[aria-label="Participants de ton équipe"] > li').should(
      "have.length",
      2,
    );
    // Listes figées : plus de sélection, de retrait ni d'annulation une fois le duel commencé.
    actionDuDuel("Modifier la sélection").should("not.exist");
    actionDuDuel("Retirer ma confirmation").should("not.exist");
    actionDuDuel("Annuler le duel").should("not.exist");
  });

  it("sépare les duels en cours des terminés et explique la synchronisation, l’égalité et le un contre un", () => {
    const etat = etatSansEquipe();
    etat.equipe = equipeFoulees("member", [
      membre(LEA, "captain"),
      membre(MOI),
      membre(SAM),
    ]);
    etat.classement = classement([
      ligne(LEA, 1, 6000, 1, "captain"),
      ligne(MOI, 2, 4000, 1),
    ]);
    etat.duels = [
      duel({
        id: DUEL_SOLO,
        status: "preparing",
        participantCount: 1,
        answeredAt: instant(-3 * HEURE),
        pendingUntil: instant(69 * HEURE),
        myTeam: cote("challenger", 1, 0),
        opponent: adversaire(ECLAIRS, 1),
        me: moi("member", { selected: true }),
        lineup: [{ player: MOI, confirmed: false }],
      }),
      duel({
        id: DUEL_SYNCHRO,
        status: "syncing",
        createdAt: instant(-10 * JOUR),
        answeredAt: instant(-9 * JOUR),
        ...bornes(-7 * JOUR - 2 * HEURE),
        myTeam: cote("challenged", 2, 2, 16800),
        opponent: adversaire(RAPIDES, 2, 15200),
        me: moi("member", {
          selected: true,
          confirmed: true,
          contributionMeters: 9300,
        }),
        lineup: [
          { player: LEA, confirmed: true },
          { player: MOI, confirmed: true },
        ],
      }),
      duel({
        id: DUEL_EGALITE,
        status: "closed",
        createdAt: instant(-22 * JOUR),
        answeredAt: instant(-21 * JOUR),
        ...bornes(-20 * JOUR),
        finishedAt: instant(-12 * JOUR + 2 * MINUTE),
        myTeam: cote("challenger", 2, 2, 12000),
        opponent: adversaire(COMETES, 2, 12000),
        me: moi("member"),
        result: { winnerTeamId: null, draw: true },
        lineup: [
          { player: LEA, confirmed: true },
          { player: SAM, confirmed: true },
        ],
      }),
      duel({
        id: DUEL_GAGNE,
        status: "closed",
        participantCount: 1,
        createdAt: instant(-32 * JOUR),
        answeredAt: instant(-31 * JOUR),
        ...bornes(-30 * JOUR),
        finishedAt: instant(-22 * JOUR + 2 * MINUTE),
        myTeam: cote("challenged", 1, 1, 6500),
        opponent: adversaire(BLEUS, 1, 4000),
        me: moi("member", {
          selected: true,
          confirmed: true,
          contributionMeters: 6500,
        }),
        result: { winnerTeamId: FOULEES.id, draw: false },
        lineup: [{ player: MOI, confirmed: true }],
      }),
      duel({
        id: DUEL_REFUSE,
        status: "declined",
        createdAt: instant(-6 * JOUR),
        pendingUntil: null,
        answeredAt: instant(-5 * JOUR),
        finishedAt: instant(-5 * JOUR),
        opponent: adversaire(LENTS),
        me: moi("member"),
      }),
    ];
    simulerOngletEquipes(etat);
    let duelsEnPanne = true;
    cy.intercept({ method: "GET", pathname: "/api/duels" }, (req) => {
      if (duelsEnPanne) req.reply(503, { error: "Service Unavailable" });
    });
    // Duel devenu inaccessible entre la liste et son ouverture.
    cy.intercept(
      { method: "GET", pathname: `/api/duels/${DUEL_REFUSE}` },
      { statusCode: 404, body: { error: "Duel introuvable." } },
    );
    let confirmations = 0;
    cy.intercept(
      { method: "PUT", pathname: "/api/duels/*/confirmation" },
      (req) => {
        confirmations += 1;
        req.reply(500, { error: "Internal Server Error" });
      },
    );

    visit("/amis?onglet=equipes&section=duels");
    ongletEquipes()
      .contains('[role="alert"]', "Impossible de charger les duels.")
      .contains("button", "Réessayer")
      .then(() => {
        duelsEnPanne = false;
      })
      .click();

    cy.contains(".sq-duel-group", "En cours et à venir")
      .find(".sq-duel-card")
      .should(($cartes) => {
        expect($cartes).to.have.length(2);
        expect($cartes.eq(0).find(".sq-duel-badge").text()).to.equal(
          "En préparation",
        );
        expect($cartes.eq(0).text())
          .to.contain("Contre Les Éclairs")
          .and.contain("Ta confirmation est attendue.");
        expect($cartes.eq(1).find(".sq-duel-badge").text()).to.equal(
          "Synchronisation en cours",
        );
        expect($cartes.eq(1).text())
          .to.contain("Synchronisation jusqu’au")
          .and.contain("Ta contribution individuelle : 9,3 km");
      });
    cy.contains(".sq-duel-group", "Terminés")
      .find(".sq-duel-card")
      .should(($cartes) => {
        expect($cartes).to.have.length(3);
        expect($cartes.eq(0).text())
          .to.contain("Les Comètes")
          .and.contain("Égalité");
        expect($cartes.eq(1).text())
          .to.contain("Team Bleue")
          .and.contain("Équipe gagnante : Les Foulées");
        expect($cartes.eq(2).find(".sq-duel-badge").text()).to.equal("Refusé");
      });

    cy.get('button[aria-label="Voir le duel contre Les Comètes"]').click();
    cy.contains("h4", "Résultat").should("be.visible");
    cy.get(".sq-duel-result").should("have.text", "Égalité");
    cy.contains(
      "Les deux équipes ont parcouru la même distance, au mètre près.",
    ).should("be.visible");
    cy.get(".sq-duel-score dd").should(($totaux) => {
      expect($totaux.eq(0).text()).to.equal("12,0 km");
      expect($totaux.eq(1).text()).to.equal("12,0 km");
    });
    cy.contains(".sq-duel-detail button", "Retour aux duels").click();
    cy.focused().should(
      "have.attr",
      "aria-label",
      "Voir le duel contre Les Comètes",
    );

    cy.get('button[aria-label="Voir le duel contre Club des Rapides"]').click();
    cy.contains(
      "La compétition est finie. Une sortie faite hors ligne pendant la compétition compte encore si elle est envoyée avant la date limite.",
    ).should("be.visible");
    cy.contains(".sq-duel-timeline dt", "Date limite de synchronisation")
      .next("dd")
      .invoke("text")
      .should("match", /\(dans .+\)$/);
    cy.contains("h4", "Score provisoire").should("be.visible");
    cy.contains(".sq-duel-detail button", "Retour aux duels").click();

    // Un contre un, dernier participant attendu : le duel commencerait à la confirmation.
    cy.get('button[aria-label="Voir le duel contre Les Éclairs"]').click();
    cy.contains(".sq-duel-detail .sq-team-fact", "1 contre 1").should(
      "be.visible",
    );
    actionDuDuel("Confirmer ma participation").click();
    cy.get(".sq-duel-confirm")
      .should("have.focus")
      .within(() => {
        cy.contains(
          "Tu es le dernier participant attendu : le duel commencera dès ta confirmation.",
        ).should("be.visible");
        cy.contains(
          "En un contre un, ce total est ta distance : l’équipe Les Éclairs verra donc exactement la distance de tes sorties de course.",
        ).should("be.visible");
        cy.contains("button", "Annuler").click();
      });
    actionDuDuel("Confirmer ma participation").should("have.focus");
    cy.then(() => expect(confirmations, "confirmations envoyées").to.equal(0));
    cy.contains(".sq-duel-detail button", "Retour aux duels").click();

    cy.get('button[aria-label="Voir le duel contre Les Lents"]').click();
    cy.contains(
      '[role="alert"]',
      "Duel introuvable. Il n’est plus accessible depuis ton équipe.",
    ).should("be.visible");
  });
});
