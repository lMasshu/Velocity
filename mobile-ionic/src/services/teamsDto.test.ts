import { describe, expect, it } from "vitest";
import {
  isOpenDuelStatus,
  isValidTeamName,
  normalizeTeamName,
  normalizeTeamSearch,
  toDuel,
  toDuelDetail,
  toMyTeam,
  toReceivedTeamInvitation,
  toSentTeamInvitation,
  toTeamLeaderboard,
  toTeamPlayer,
  toTeamSportSchedule,
  toTeamSummary,
  toTeamProfile,
  toTeamRanking,
  toValidList,
  type DuelStatus,
} from "./teamsDto";

/* Exemples du contrat (docs/api-reference.md, « Équipes et duels »). */

const LEA = {
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  level: 8,
  experience: 7250,
  createdAt: "2026-09-14T08:12:45.000Z",
  avatarUrl:
    "/api/players/1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71/avatar?v=1764320400000",
  practicedSport: "run",
  accountVisibility: "public",
};

const HUGO = {
  id: "5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d",
  username: "Hugo",
  level: 5,
  experience: 4120,
  createdAt: "2026-10-02T17:40:00.000Z",
  avatarUrl: null,
  practicedSport: null,
  accountVisibility: "public",
};

const ZOE = {
  id: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  username: "Zoe",
  level: 6,
  experience: 5600,
  createdAt: "2026-10-20T06:55:13.000Z",
  avatarUrl: null,
  practicedSport: "trail",
  accountVisibility: "private",
};

const SAM = {
  id: "e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8",
  username: "Sam",
  level: 9,
  experience: 8300,
  createdAt: "2026-08-30T19:21:07.000Z",
  avatarUrl: null,
  practicedSport: "bike",
  accountVisibility: "public",
};

const MAX = {
  id: "0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d",
  username: "Max",
  level: 2,
  experience: 1500,
  createdAt: "2026-11-20T12:00:00.000Z",
  avatarUrl: null,
  practicedSport: null,
  accountVisibility: "public",
};

const FOULEES_ID = "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60";
const RAPIDES_ID = "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b";

const MY_TEAM = {
  id: FOULEES_ID,
  name: "Les Foulées",
  avatarUrl: null,
  createdAt: "2026-11-02T18:04:11.532Z",
  myRole: "captain",
  nameEditableAt: null,
  avatarEditableAt: null,
  maxMembers: 20,
  sport: {
    current: "run",
    next: { sport: "trail", startsAt: "2026-12-07T00:00:00.000Z" },
  },
  points: 102,
  rank: 1,
  hasOpenDuel: false,
  members: [
    {
      player: LEA,
      role: "captain",
      joinedAt: "2026-11-02T18:04:11.532Z",
      isMe: true,
    },
    {
      player: HUGO,
      role: "member",
      joinedAt: "2026-11-03T07:31:58.004Z",
      isMe: false,
    },
    {
      player: ZOE,
      role: "member",
      joinedAt: "2026-11-20T21:10:42.731Z",
      isMe: false,
    },
  ],
};

const LEADERBOARD = {
  week: { start: "2026-11-30T00:00:00.000Z", end: "2026-12-07T00:00:00.000Z" },
  sport: "run",
  entries: [
    {
      rank: 1,
      isMe: true,
      player: HUGO,
      role: "member",
      distanceMeters: 12000,
      activityCount: 3,
    },
    {
      rank: 1,
      isMe: false,
      player: LEA,
      role: "captain",
      distanceMeters: 12000,
      activityCount: 2,
    },
  ],
  unranked: [{ player: ZOE, role: "member" }],
};

const RAPIDES = {
  id: RAPIDES_ID,
  name: "Club des Rapides",
  avatarUrl: null,
  memberCount: 7,
  sport: "bike",
};

const TEAM_PROFILE = {
  id: RAPIDES_ID,
  name: "Club des Rapides",
  avatarUrl: `/api/teams/${RAPIDES_ID}/avatar?v=1796817600000`,
  createdAt: "2026-11-02T18:04:11.532Z",
  memberCount: 7,
  sport: "bike",
  points: 58,
  rank: 2,
  hasOpenDuel: true,
};

const RECEIVED_INVITATION = {
  id: "3e5f7a9b-1c2d-4e3f-9a5b-6c7d8e9f0a1b",
  createdAt: "2026-12-04T20:15:32.418Z",
  team: RAPIDES,
  inviter: SAM,
};

const SENT_INVITATION = {
  id: "8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e",
  createdAt: "2026-12-05T09:12:03.250Z",
  player: MAX,
};

/** Duel en cours vu par Lea, tel que le liste `GET /api/duels` (sans sélection). */
const ACTIVE_DUEL = {
  id: "7c6b5a49-3e2d-4c1b-8a9f-0e1d2c3b4a59",
  status: "active",
  sport: "run",
  participantCount: 2,
  createdAt: "2026-12-01T17:20:41.000Z",
  pendingUntil: null,
  answeredAt: "2026-12-01T18:02:03.120Z",
  startsAt: "2026-12-03T19:45:10.250Z",
  competitionEndsAt: "2026-12-10T19:45:10.250Z",
  syncEndsAt: "2026-12-11T19:45:10.250Z",
  finishedAt: null,
  myTeam: {
    id: FOULEES_ID,
    name: "Les Foulées",
    side: "challenger",
    selectedCount: 2,
    confirmedCount: 2,
    distanceMeters: 23750,
  },
  opponent: {
    id: RAPIDES_ID,
    name: "Club des Rapides",
    confirmedCount: 2,
    distanceMeters: 19100,
  },
  me: {
    role: "captain",
    selected: true,
    confirmed: true,
    contributionMeters: 12000,
  },
  result: null,
};

const ACTIVE_DUEL_DETAIL = {
  ...ACTIVE_DUEL,
  lineup: [
    { player: HUGO, confirmed: true },
    { player: LEA, confirmed: true },
  ],
};

/** Proposition en attente de réponse : ni bornes, ni totaux, ni résultat. */
const PROPOSED_DUEL = {
  ...ACTIVE_DUEL,
  status: "proposed",
  pendingUntil: "2026-12-03T17:20:41.000Z",
  answeredAt: null,
  startsAt: null,
  competitionEndsAt: null,
  syncEndsAt: null,
  myTeam: {
    ...ACTIVE_DUEL.myTeam,
    selectedCount: 0,
    confirmedCount: 0,
    distanceMeters: null,
  },
  opponent: {
    ...ACTIVE_DUEL.opponent,
    confirmedCount: 0,
    distanceMeters: null,
  },
  me: {
    role: "captain",
    selected: false,
    confirmed: false,
    contributionMeters: null,
  },
};

const CLOSED_DUEL = {
  ...ACTIVE_DUEL,
  status: "closed",
  finishedAt: "2026-12-11T19:46:30.004Z",
  result: {
    winnerTeamId: FOULEES_ID,
    draw: false,
    points: { myTeam: 102, opponent: 53 },
  },
};

/** Copie de `value` sans le champ `key`. */
function without(value: Record<string, unknown>, key: string) {
  return Object.fromEntries(
    Object.entries(value).filter(([name]) => name !== key),
  );
}

describe("joueur d'une équipe", () => {
  it("recopie les champs du contrat, et seulement eux", () => {
    expect(
      toTeamPlayer({ ...LEA, email: "lea@example.com", following: true }),
    ).toEqual(LEA);
  });

  it("une photo absente vaut null ; un sport du profil inconnu ne fait pas écarter le joueur", () => {
    expect(
      toTeamPlayer({ ...without(HUGO, "avatarUrl"), practicedSport: "padel" }),
    ).toEqual({ ...HUGO, avatarUrl: null, practicedSport: null });
    expect(toTeamPlayer({ ...ZOE, practicedSport: 3 })).toEqual({
      ...ZOE,
      practicedSport: null,
    });
  });

  it("recopie le cadre d'avatar équipé et ignore une valeur illisible", () => {
    expect(toTeamPlayer({ ...LEA, equippedFrame: "frame-level-5" })).toEqual({
      ...LEA,
      equippedFrame: "frame-level-5",
    });
    expect(toTeamPlayer({ ...LEA, equippedFrame: null })).not.toHaveProperty(
      "equippedFrame",
    );
    expect(toTeamPlayer({ ...LEA, equippedFrame: 5 })).toEqual(LEA);
  });

  it.each<[string, unknown]>([
    ["sans identifiant", without(LEA, "id")],
    ["au pseudo vide", { ...LEA, username: " " }],
    ["au niveau en texte", { ...LEA, level: "8" }],
    ["aux points de progression négatifs", { ...LEA, experience: -1 }],
    ["à la date d'inscription illisible", { ...LEA, createdAt: "hier" }],
    ["à la photo illisible", { ...LEA, avatarUrl: 42 }],
    ["à la visibilité inconnue", { ...LEA, accountVisibility: "friends" }],
    ["sans visibilité", without(LEA, "accountVisibility")],
    ["qui n'est pas un objet", "Lea"],
    ["qui est une liste", [LEA]],
    ["absent", null],
  ])("écarte un joueur %s", (_cas, value) => {
    expect(toTeamPlayer(value)).toBeNull();
  });
});

describe("profil public d'équipe", () => {
  it("recopie l'identité et les seules informations d'équipe", () => {
    expect(toTeamProfile({ ...TEAM_PROFILE, members: [LEA] })).toEqual(
      TEAM_PROFILE,
    );
  });

  it.each<[string, unknown]>([
    ["sans identifiant", without(TEAM_PROFILE, "id")],
    ["au nom vide", { ...TEAM_PROFILE, name: " " }],
    ["à la photo illisible", { ...TEAM_PROFILE, avatarUrl: 7 }],
    ["à la date illisible", { ...TEAM_PROFILE, createdAt: "hier" }],
    ["au nombre de membres négatif", { ...TEAM_PROFILE, memberCount: -1 }],
    ["au sport inconnu", { ...TEAM_PROFILE, sport: "row" }],
    ["sans points d'équipe", without(TEAM_PROFILE, "points")],
    ["au rang nul", { ...TEAM_PROFILE, rank: 0 }],
  ])("refuse le profil avec %s", (_cas, value) => {
    expect(toTeamProfile(value)).toBeNull();
  });
});

describe("mon équipe", () => {
  it("lit l'exemple du contrat", () => {
    expect(toMyTeam(MY_TEAM)).toEqual(MY_TEAM);
  });

  it("écarte un membre illisible sans perdre l'équipe", () => {
    const team = toMyTeam({
      ...MY_TEAM,
      members: [
        ...MY_TEAM.members,
        { ...MY_TEAM.members[1], role: "coach" },
        { ...MY_TEAM.members[1], joinedAt: "jamais" },
        { ...MY_TEAM.members[1], isMe: "non" },
        { ...MY_TEAM.members[1], player: { ...HUGO, id: 7 } },
        null,
      ],
    });

    expect(team?.members).toEqual(MY_TEAM.members);
  });

  it("accepte un sport sans changement programmé", () => {
    expect(toTeamSportSchedule({ current: "swim", next: null })).toEqual({
      current: "swim",
      next: null,
    });
  });

  it.each<[string, unknown]>([
    ["un rôle inconnu", { ...MY_TEAM, myRole: "coach" }],
    ["un nom vide", { ...MY_TEAM, name: "" }],
    ["une date de création illisible", { ...MY_TEAM, createdAt: "2026-13-45" }],
    [
      "une date de disponibilité illisible",
      { ...MY_TEAM, nameEditableAt: "demain" },
    ],
    ["sans photo d'équipe", without(MY_TEAM, "avatarUrl")],
    ["un plafond nul", { ...MY_TEAM, maxMembers: 0 }],
    ["un sport inconnu", { ...MY_TEAM, sport: { current: "row", next: null } }],
    [
      "un changement au sport inconnu",
      {
        ...MY_TEAM,
        sport: {
          current: "run",
          next: { sport: "row", startsAt: "2026-12-07T00:00:00.000Z" },
        },
      },
    ],
    [
      "un changement à la date illisible",
      {
        ...MY_TEAM,
        sport: { current: "run", next: { sport: "trail", startsAt: "lundi" } },
      },
    ],
    ["sans programme de sport", without(MY_TEAM, "sport")],
    ["des membres qui ne sont pas une liste", { ...MY_TEAM, members: {} }],
    ["sans membres", without(MY_TEAM, "members")],
    ["des points négatifs", { ...MY_TEAM, points: -1 }],
    ["sans indication de duel ouvert", without(MY_TEAM, "hasOpenDuel")],
  ])("refuse une équipe avec %s", (_cas, value) => {
    expect(toMyTeam(value)).toBeNull();
  });
});

describe("classement des équipes (#199)", () => {
  const RANKING = {
    teams: [
      { rank: 1, team: RAPIDES, points: 102, wins: 1, draws: 0, losses: 0 },
      {
        rank: 2,
        team: { ...RAPIDES, id: FOULEES_ID, name: "Les Foulées" },
        points: 53,
        wins: 0,
        draws: 0,
        losses: 1,
      },
    ],
    me: { rank: 2, points: 53 },
  };

  it("lit l'exemple du contrat, avec ou sans équipe", () => {
    expect(toTeamRanking(RANKING)).toEqual(RANKING);
    expect(toTeamRanking({ ...RANKING, me: null })).toEqual({
      ...RANKING,
      me: null,
    });
  });

  it("écarte une ligne illisible sans perdre les autres", () => {
    const ranking = toTeamRanking({
      ...RANKING,
      teams: [...RANKING.teams, { ...RANKING.teams[0], points: -1 }],
    });
    expect(ranking?.teams).toEqual(RANKING.teams);
  });

  it.each<[string, unknown]>([
    ["sans liste", { me: null }],
    ["sans ma place", { teams: [] }],
    ["à ma place au rang nul", { teams: [], me: { rank: 0, points: 0 } }],
  ])("refuse un classement %s", (_cas, value) => {
    expect(toTeamRanking(value)).toBeNull();
  });
});

describe("classement hebdomadaire", () => {
  it("lit l'exemple du contrat, membre à la distance privée compris", () => {
    expect(toTeamLeaderboard(LEADERBOARD)).toEqual(LEADERBOARD);
  });

  it("écarte les lignes illisibles sans perdre le classement", () => {
    const [first] = LEADERBOARD.entries;
    const leaderboard = toTeamLeaderboard({
      ...LEADERBOARD,
      entries: [
        ...LEADERBOARD.entries,
        { ...first, rank: 0 },
        { ...first, distanceMeters: -5 },
        { ...first, activityCount: 1.5 },
        { ...first, role: "coach" },
        { ...first, isMe: 1 },
        { ...first, player: null },
      ],
      unranked: [...LEADERBOARD.unranked, { role: "member" }, "Zoe"],
    });

    expect(leaderboard?.entries).toEqual(LEADERBOARD.entries);
    expect(leaderboard?.unranked).toEqual(LEADERBOARD.unranked);
  });

  it.each<[string, unknown]>([
    [
      "une semaine qui finit avant de commencer",
      {
        ...LEADERBOARD,
        week: { start: LEADERBOARD.week.end, end: LEADERBOARD.week.start },
      },
    ],
    [
      "une semaine illisible",
      { ...LEADERBOARD, week: { start: "lundi", end: LEADERBOARD.week.end } },
    ],
    ["un sport inconnu", { ...LEADERBOARD, sport: "row" }],
    ["des lignes qui ne sont pas une liste", { ...LEADERBOARD, entries: null }],
    ["sans membres non classés", without(LEADERBOARD, "unranked")],
  ])("refuse un classement avec %s", (_cas, value) => {
    expect(toTeamLeaderboard(value)).toBeNull();
  });
});

describe("invitations et équipes adverses", () => {
  it("lit les exemples du contrat", () => {
    expect(toReceivedTeamInvitation(RECEIVED_INVITATION)).toEqual(
      RECEIVED_INVITATION,
    );
    expect(toSentTeamInvitation(SENT_INVITATION)).toEqual(SENT_INVITATION);
    expect(toTeamSummary(RAPIDES)).toEqual(RAPIDES);
  });

  it.each<[string, unknown]>([
    ["un sport inconnu", { ...RAPIDES, sport: "row" }],
    ["une photo illisible", { ...RAPIDES, avatarUrl: 7 }],
    ["sans champ photo", without(RAPIDES, "avatarUrl")],
    ["un nombre de membres négatif", { ...RAPIDES, memberCount: -1 }],
    ["un nombre de membres en texte", { ...RAPIDES, memberCount: "7" }],
    ["sans nom", without(RAPIDES, "name")],
  ])("refuse une équipe adverse avec %s", (_cas, value) => {
    expect(toTeamSummary(value)).toBeNull();
  });

  it("refuse une invitation reçue dont l'équipe, l'auteur ou la date est illisible", () => {
    expect(
      toReceivedTeamInvitation({
        ...RECEIVED_INVITATION,
        team: { ...RAPIDES, sport: "row" },
      }),
    ).toBeNull();
    expect(
      toReceivedTeamInvitation({
        ...RECEIVED_INVITATION,
        inviter: { id: "x" },
      }),
    ).toBeNull();
    expect(
      toReceivedTeamInvitation({ ...RECEIVED_INVITATION, createdAt: "demain" }),
    ).toBeNull();
    expect(
      toSentTeamInvitation({ ...SENT_INVITATION, player: undefined }),
    ).toBeNull();
  });
});

describe("duels", () => {
  it("lit le duel en cours du contrat ; la liste ne recopie pas la sélection", () => {
    expect(toDuel(ACTIVE_DUEL_DETAIL)).toEqual(ACTIVE_DUEL);
    expect(toDuelDetail(ACTIVE_DUEL_DETAIL)).toEqual(ACTIVE_DUEL_DETAIL);
  });

  it("lit une proposition et une préparation, avec leur échéance", () => {
    expect(toDuel(PROPOSED_DUEL)).toEqual(PROPOSED_DUEL);

    const preparing = {
      ...PROPOSED_DUEL,
      status: "preparing",
      answeredAt: "2026-12-01T18:02:03.120Z",
      pendingUntil: "2026-12-04T18:02:03.120Z",
    };
    expect(toDuel(preparing)).toEqual(preparing);
    expect(toDuel({ ...PROPOSED_DUEL, pendingUntil: null })).toBeNull();
  });

  it("lit la synchronisation, puis la clôture avec un gagnant ou une égalité", () => {
    const syncing = { ...ACTIVE_DUEL, status: "syncing" };
    expect(toDuel(syncing)).toEqual(syncing);
    expect(toDuel(CLOSED_DUEL)).toEqual(CLOSED_DUEL);

    const draw = {
      ...CLOSED_DUEL,
      result: {
        winnerTeamId: null,
        draw: true,
        points: { myTeam: 50, opponent: 50 },
      },
    };
    expect(toDuel(draw)).toEqual(draw);
  });

  it("garde le résultat sans points d'un duel antérieur aux points d'équipe (#199)", () => {
    const legacy = {
      ...CLOSED_DUEL,
      result: { winnerTeamId: FOULEES_ID, draw: false, points: null },
    };
    expect(toDuel(legacy)?.result).toEqual(legacy.result);
    expect(
      toDuel({
        ...CLOSED_DUEL,
        result: {
          winnerTeamId: FOULEES_ID,
          draw: false,
          points: { myTeam: -1, opponent: 3 },
        },
      })?.result?.points,
    ).toBeNull();
  });

  it("refuse un résultat que les deux équipes ne pourraient pas afficher pareil", () => {
    expect(
      toDuel({
        ...CLOSED_DUEL,
        result: { winnerTeamId: FOULEES_ID, draw: true },
      }),
    ).toBeNull();
    expect(
      toDuel({
        ...CLOSED_DUEL,
        result: {
          winnerTeamId: "c0ffee00-0000-4000-8000-000000000000",
          draw: false,
        },
      }),
    ).toBeNull();
    expect(
      toDuel({ ...CLOSED_DUEL, result: { winnerTeamId: null, draw: false } }),
    ).toBeNull();
    expect(toDuel({ ...CLOSED_DUEL, result: null })).toBeNull();
    expect(toDuel({ ...CLOSED_DUEL, finishedAt: null })).toBeNull();
  });

  it("reprend l'identifiant de l'équipe gagnante, quelle que soit sa casse dans le résultat", () => {
    const duel = toDuel({
      ...CLOSED_DUEL,
      result: { winnerTeamId: RAPIDES_ID.toUpperCase(), draw: false },
    });

    // L'écran compare `winnerTeamId` à `myTeam.id` : la même chaîne des deux côtés.
    expect(duel?.result).toEqual({
      winnerTeamId: RAPIDES_ID,
      draw: false,
      points: null,
    });
  });

  it("ramène à null les dates et le résultat sans objet pour le statut", () => {
    const duel = toDuel({
      ...ACTIVE_DUEL,
      pendingUntil: "2026-12-03T17:20:41.000Z",
      finishedAt: "2026-12-04T00:00:00.000Z",
      result: { winnerTeamId: FOULEES_ID, draw: false },
    });

    expect(duel).toEqual(ACTIVE_DUEL);
  });

  it("exige l'heure de fin d'un duel refusé ou annulé", () => {
    const declined = {
      ...PROPOSED_DUEL,
      status: "declined",
      pendingUntil: null,
      answeredAt: "2026-12-02T08:00:00.000Z",
      finishedAt: "2026-12-02T08:00:00.000Z",
    };
    expect(toDuel(declined)).toEqual(declined);

    const expired = {
      ...PROPOSED_DUEL,
      status: "cancelled",
      pendingUntil: null,
      finishedAt: PROPOSED_DUEL.pendingUntil,
    };
    expect(toDuel(expired)).toEqual(expired);
    expect(toDuel({ ...expired, finishedAt: null })).toBeNull();
  });

  it("garde un ancien participant, sans rôle dans l'équipe de son côté", () => {
    const duel = toDuel({
      ...ACTIVE_DUEL,
      me: {
        role: null,
        selected: true,
        confirmed: true,
        contributionMeters: 0,
      },
    });

    expect(duel?.me).toEqual({
      role: null,
      selected: true,
      confirmed: true,
      contributionMeters: 0,
    });
  });

  it.each<[string, unknown]>([
    ["un statut inconnu", { ...ACTIVE_DUEL, status: "paused" }],
    ["un sport inconnu", { ...ACTIVE_DUEL, sport: "row" }],
    ["aucun participant", { ...ACTIVE_DUEL, participantCount: 0 }],
    ["une date de création illisible", { ...ACTIVE_DUEL, createdAt: "hier" }],
    [
      "une réponse à la date illisible",
      { ...ACTIVE_DUEL, answeredAt: "plus tard" },
    ],
    ["un départ sans date", { ...ACTIVE_DUEL, startsAt: null }],
    ["une fin de synchronisation illisible", { ...ACTIVE_DUEL, syncEndsAt: 3 }],
    [
      "un côté inconnu",
      { ...ACTIVE_DUEL, myTeam: { ...ACTIVE_DUEL.myTeam, side: "home" } },
    ],
    [
      "un total adverse négatif",
      {
        ...ACTIVE_DUEL,
        opponent: { ...ACTIVE_DUEL.opponent, distanceMeters: -1 },
      },
    ],
    [
      "un rôle inconnu",
      { ...ACTIVE_DUEL, me: { ...ACTIVE_DUEL.me, role: "coach" } },
    ],
    [
      "une confirmation en texte",
      { ...ACTIVE_DUEL, me: { ...ACTIVE_DUEL.me, confirmed: "oui" } },
    ],
    [
      "deux fois la même équipe",
      { ...ACTIVE_DUEL, opponent: { ...ACTIVE_DUEL.opponent, id: FOULEES_ID } },
    ],
    ["sans équipe adverse", without(ACTIVE_DUEL, "opponent")],
  ])("refuse un duel avec %s", (_cas, value) => {
    expect(toDuel(value)).toBeNull();
  });

  it("lit la sélection adverse : profil public ou alias, entrées illisibles écartées", () => {
    const detail = toDuelDetail({
      ...ACTIVE_DUEL_DETAIL,
      opponentLineup: [
        { player: null, alias: "user-3f9a1c07be", confirmed: true },
        { player: LEA, alias: null, confirmed: false },
        { player: null, alias: "", confirmed: true },
        { player: null, alias: "user-0000000000", confirmed: "oui" },
      ],
    });
    expect(detail?.opponentLineup).toEqual([
      { player: null, alias: "user-3f9a1c07be", confirmed: true },
      { player: LEA, alias: null, confirmed: false },
    ]);
    expect(
      toDuelDetail({ ...ACTIVE_DUEL_DETAIL, opponentLineup: null })
        ?.opponentLineup,
    ).toBeNull();
    // Absente (API plus ancienne) ou illisible : le détail reste lisible, sans la liste.
    expect(toDuelDetail(ACTIVE_DUEL_DETAIL)).not.toHaveProperty(
      "opponentLineup",
    );
    expect(
      toDuelDetail({ ...ACTIVE_DUEL_DETAIL, opponentLineup: "Max" }),
    ).not.toHaveProperty("opponentLineup");
  });

  it("exige la sélection dans le détail : liste, ou null pour un ancien membre", () => {
    expect(toDuelDetail(ACTIVE_DUEL)).toBeNull();
    expect(toDuelDetail({ ...ACTIVE_DUEL, lineup: "Hugo" })).toBeNull();
    expect(toDuelDetail({ ...ACTIVE_DUEL, lineup: null })).toEqual({
      ...ACTIVE_DUEL,
      lineup: null,
    });
    expect(
      toDuelDetail({
        ...ACTIVE_DUEL_DETAIL,
        lineup: [
          ...ACTIVE_DUEL_DETAIL.lineup,
          { player: HUGO, confirmed: "oui" },
          {
            player: { ...HUGO, accountVisibility: "friends" },
            confirmed: true,
          },
        ],
      }),
    ).toEqual(ACTIVE_DUEL_DETAIL);
  });

  it("ne transmet aucune donnée de sortie ni position, même envoyée par erreur", () => {
    const detail = toDuelDetail({
      ...ACTIVE_DUEL_DETAIL,
      coordinates: [[2.3, 49.9]],
      track: "encoded",
      opponent: { ...ACTIVE_DUEL.opponent, lineup: [{ player: SAM }] },
      lineup: [
        {
          player: { ...HUGO, latitude: 49.9, longitude: 2.3 },
          confirmed: true,
          activityId: "a1",
          recording: {},
        },
      ],
    });

    expect(detail?.lineup).toEqual([{ player: HUGO, confirmed: true }]);
    expect(JSON.stringify(detail)).not.toMatch(
      /coordinates|latitude|longitude|recording|track|activityId|Sam/,
    );
  });
});

describe("listes", () => {
  it("écarte les entrées illisibles et refuse ce qui n'est pas une liste", () => {
    expect(toValidList([RAPIDES, { id: 1 }, null], toTeamSummary)).toEqual([
      RAPIDES,
    ]);
    expect(toValidList({ teams: [RAPIDES] }, toTeamSummary)).toBeNull();
    expect(toValidList(undefined, toTeamSummary)).toBeNull();
  });
});

describe("saisies des équipes", () => {
  const TAB = String.fromCharCode(9);
  const DEL = String.fromCharCode(0x7f);
  /** NEL (U+0085) : caractère de contrôle C1. */
  const NEL = String.fromCharCode(0x85);

  it("retire les espaces autour du nom et compte ses caractères comme l'API", () => {
    expect(normalizeTeamName("  Les Foulées  ")).toBe("Les Foulées");
    expect(normalizeTeamName("ab")).toBeNull();
    expect(normalizeTeamName("   ")).toBeNull();
    expect(normalizeTeamName("a".repeat(40))).toBe("a".repeat(40));
    expect(normalizeTeamName("a".repeat(41))).toBeNull();
    // Une émoticône compte pour un caractère, comme char_length en PostgreSQL.
    expect(normalizeTeamName("🏃🏃🏃")).toBe("🏃🏃🏃");
    expect(normalizeTeamName("🏃".repeat(40))).toBe("🏃".repeat(40));
  });

  it("refuse les caractères de contrôle et un nom entouré d'espaces", () => {
    expect(normalizeTeamName(`Les${TAB}Foulées`)).toBeNull();
    expect(normalizeTeamName(`Les${DEL}Foulées`)).toBeNull();
    expect(normalizeTeamName(`Les${NEL}Foulées`)).toBeNull();
    expect(isValidTeamName(" Les Foulées")).toBe(false);
    expect(isValidTeamName("Les Foulées")).toBe(true);
  });

  it("borne la recherche d'une équipe adverse", () => {
    expect(normalizeTeamSearch("  ra  ")).toBe("ra");
    expect(normalizeTeamSearch(" r ")).toBeNull();
    expect(normalizeTeamSearch("r".repeat(40))).toBe("r".repeat(40));
    expect(normalizeTeamSearch("r".repeat(41))).toBeNull();
  });

  it("distingue les duels ouverts des duels terminés", () => {
    const open: DuelStatus[] = ["proposed", "preparing", "active", "syncing"];
    const finished: DuelStatus[] = ["closed", "declined", "cancelled"];

    expect(open.every(isOpenDuelStatus)).toBe(true);
    expect(finished.some(isOpenDuelStatus)).toBe(false);
  });
});
