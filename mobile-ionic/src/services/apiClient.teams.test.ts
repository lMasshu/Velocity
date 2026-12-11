import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError } from "./apiClient";

/* Méthodes des équipes et des duels (#150), d'après docs/api-reference.md. */

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

/** Réponse `204` : le client ne doit pas lire de corps. */
function emptyResponse() {
  return {
    ok: true,
    status: 204,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  };
}

const API = "http://test-api:3000";
const AUTH_ONLY = { Authorization: "Bearer jwt" };
const JSON_HEADERS = {
  "Content-Type": "application/json",
  Authorization: "Bearer jwt",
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

const LEA = {
  ...HUGO,
  id: "1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71",
  username: "Lea",
  practicedSport: "run",
};

const FOULEES_ID = "6f1c2a90-3b1e-4d7a-9c5e-2f8b7a1d4e60";
const RAPIDES_ID = "b2d4e6f8-1a3c-4e5f-8a7b-9c0d1e2f3a4b";
const DUEL_ID = "7c6b5a49-3e2d-4c1b-8a9f-0e1d2c3b4a59";
const INVITATION_ID = "3e5f7a9b-1c2d-4e3f-9a5b-6c7d8e9f0a1b";

const MY_TEAM = {
  id: FOULEES_ID,
  name: "Les Foulées",
  avatarUrl: null,
  createdAt: "2026-11-02T18:04:11.532Z",
  myRole: "captain",
  nameEditableAt: null,
  avatarEditableAt: null,
  maxMembers: 20,
  sport: { current: "run", next: null },
  points: 0,
  rank: 1,
  hasOpenDuel: false,
  members: [
    {
      player: LEA,
      role: "captain",
      joinedAt: "2026-11-02T18:04:11.532Z",
      isMe: true,
    },
  ],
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
  hasOpenDuel: false,
};

const PREPARING_DUEL = {
  id: DUEL_ID,
  status: "preparing",
  sport: "run",
  participantCount: 1,
  createdAt: "2026-12-01T17:20:41.000Z",
  pendingUntil: "2026-12-04T18:02:03.120Z",
  answeredAt: "2026-12-01T18:02:03.120Z",
  startsAt: null,
  competitionEndsAt: null,
  syncEndsAt: null,
  finishedAt: null,
  myTeam: {
    id: FOULEES_ID,
    name: "Les Foulées",
    side: "challenger",
    selectedCount: 1,
    confirmedCount: 0,
    distanceMeters: null,
  },
  opponent: {
    id: RAPIDES_ID,
    name: "Club des Rapides",
    confirmedCount: 1,
    distanceMeters: null,
  },
  me: {
    role: "captain",
    selected: true,
    confirmed: false,
    contributionMeters: null,
  },
  result: null,
};

const PREPARING_DETAIL = {
  ...PREPARING_DUEL,
  lineup: [{ player: LEA, confirmed: false }],
};

describe("ApiClient : équipes et duels", () => {
  let client: ApiClient;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = new ApiClient(API);
    client.setAuthToken("jwt");
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Adresse et options de la n-ième requête envoyée. */
  const request = (index = 0) => {
    const [url, init] = fetchMock.mock.calls[index];
    return { url, init };
  };

  describe("équipes", () => {
    it("lit le profil public avec son DTO validé", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { team: TEAM_PROFILE }),
      );

      expect(
        await client.getTeamProfile(RAPIDES_ID, controller.signal),
      ).toEqual(TEAM_PROFILE);
      expect(request()).toEqual({
        url: `${API}/api/teams/${RAPIDES_ID}`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });

      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { team: { ...TEAM_PROFILE, memberCount: -1 } }),
      );
      await expect(client.getTeamProfile(RAPIDES_ID)).rejects.toThrow(
        "Profil d’équipe invalide.",
      );
    });

    it("télécharge une photo d'équipe avec le jeton et l'URL versionnée", async () => {
      const controller = new AbortController();
      const image = new Blob(["image"], { type: "image/png" });
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        blob: async () => image,
      });
      const avatarUrl = TEAM_PROFILE.avatarUrl;

      expect(
        await client.fetchTeamAvatar(RAPIDES_ID, avatarUrl, controller.signal),
      ).toBe(image);
      expect(request()).toEqual({
        url: `${API}${avatarUrl}`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });

      await expect(
        client.fetchTeamAvatar(RAPIDES_ID, "https://example.test/avatar"),
      ).rejects.toThrow("URL de photo d’équipe invalide.");
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it("met à jour le nom et la photo via les mutations d'équipe", async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { team: MY_TEAM }));
      expect(await client.renameMyTeam("Les Relais")).toEqual(MY_TEAM);
      expect(request()).toMatchObject({
        url: `${API}/api/teams/me/name`,
        init: {
          method: "PUT",
          headers: JSON_HEADERS,
          body: JSON.stringify({ name: "Les Relais" }),
        },
      });

      fetchMock.mockResolvedValueOnce(jsonResponse(200, { team: MY_TEAM }));
      expect(
        await client.uploadTeamAvatar("data:image/jpeg;base64,AAAA"),
      ).toEqual(MY_TEAM);
      expect(request(1)).toMatchObject({
        url: `${API}/api/teams/me/avatar`,
        init: {
          method: "PUT",
          headers: JSON_HEADERS,
          body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
        },
      });

      fetchMock.mockResolvedValueOnce(jsonResponse(200, { team: MY_TEAM }));
      expect(await client.deleteTeamAvatar()).toEqual(MY_TEAM);
      expect(request(2)).toMatchObject({
        url: `${API}/api/teams/me/avatar`,
        init: { method: "DELETE", headers: AUTH_ONLY },
      });
    });

    it("préserve le code et l’échéance du délai de modification", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(409, {
          code: "TEAM_PROFILE_COOLDOWN",
          field: "name",
          availableAt: "2026-12-09T12:00:00.000Z",
          error: "Nom bientôt modifiable.",
        }),
      );

      await expect(client.renameMyTeam("Les Relais")).rejects.toMatchObject({
        status: 409,
        code: "TEAM_PROFILE_COOLDOWN",
        message: "Nom bientôt modifiable.",
        teamProfileCooldown: {
          field: "name",
          availableAt: "2026-12-09T12:00:00.000Z",
        },
      });
    });

    it("lit mon équipe, ou son absence", async () => {
      const controller = new AbortController();
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { team: null }));
      expect(await client.getMyTeam(controller.signal)).toBeNull();
      expect(request()).toEqual({
        url: `${API}/api/teams/me`,
        init: { method: "GET", signal: controller.signal, headers: AUTH_ONLY },
      });

      fetchMock.mockResolvedValueOnce(jsonResponse(200, { team: MY_TEAM }));
      expect(await client.getMyTeam()).toEqual(MY_TEAM);

      fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));
      await expect(client.getMyTeam()).rejects.toThrow(
        "Réponse d’équipe invalide.",
      );
    });

    it("crée une équipe sans transmettre de champ hors contrat", async () => {
      fetchMock.mockResolvedValue(jsonResponse(201, { team: MY_TEAM }));
      const form = { name: "Les Foulées", sport: "run" as const, draft: true };

      expect(await client.createTeam(form)).toEqual(MY_TEAM);
      const { url, init } = request();
      expect(url).toBe(`${API}/api/teams`);
      expect(init).toMatchObject({ method: "POST", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({
        name: "Les Foulées",
        sport: "run",
      });
    });

    it("transmet un refus de l'API avec son code", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(409, {
          code: "ALREADY_IN_TEAM",
          error: "Tu fais déjà partie d’une équipe.",
        }),
      );

      await expect(
        client.createTeam({ name: "Les Foulées", sport: "run" }),
      ).rejects.toEqual(
        new ApiError(
          "Tu fais déjà partie d’une équipe.",
          409,
          "ALREADY_IN_TEAM",
        ),
      );
    });

    it("lit le classement hebdomadaire et refuse un classement illisible", async () => {
      const leaderboard = {
        week: {
          start: "2026-11-30T00:00:00.000Z",
          end: "2026-12-07T00:00:00.000Z",
        },
        sport: "run",
        entries: [
          {
            rank: 1,
            isMe: true,
            player: LEA,
            role: "captain",
            distanceMeters: 12000,
            activityCount: 2,
          },
        ],
        unranked: [],
      };
      fetchMock.mockResolvedValueOnce(jsonResponse(200, leaderboard));
      expect(await client.getTeamLeaderboard()).toEqual(leaderboard);
      expect(request().url).toBe(`${API}/api/teams/me/leaderboard`);

      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { leaderboard: leaderboard.entries }),
      );
      await expect(client.getTeamLeaderboard()).rejects.toThrow(
        "Classement hebdomadaire invalide.",
      );
    });

    it("programme le sport de la semaine suivante", async () => {
      const schedule = {
        current: "run",
        next: { sport: "trail", startsAt: "2026-12-07T00:00:00.000Z" },
      };
      fetchMock.mockResolvedValue(jsonResponse(200, { sport: schedule }));

      expect(await client.scheduleTeamSport("trail")).toEqual(schedule);
      const { url, init } = request();
      expect(url).toBe(`${API}/api/teams/me/sport`);
      expect(init).toMatchObject({ method: "PUT", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ sport: "trail" });
    });

    it("liste les invitations envoyées et reçues, sans les entrées illisibles", async () => {
      const sent = {
        id: "8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e",
        createdAt: "2026-12-05T09:12:03.250Z",
        player: HUGO,
      };
      const received = {
        id: INVITATION_ID,
        createdAt: "2026-12-04T20:15:32.418Z",
        team: RAPIDES,
        inviter: LEA,
      };
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(200, { invitations: [sent, { id: "x" }] }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            invitations: [received, { ...received, team: null }],
          }),
        );

      expect(await client.getSentTeamInvitations()).toEqual([sent]);
      expect(await client.getReceivedTeamInvitations()).toEqual([received]);
      expect(request(0).url).toBe(`${API}/api/teams/me/invitations`);
      expect(request(1).url).toBe(`${API}/api/teams/invitations`);

      fetchMock.mockResolvedValueOnce(jsonResponse(200, { invitations: "?" }));
      await expect(client.getReceivedTeamInvitations()).rejects.toThrow(
        "Invitations d’équipe invalides.",
      );
    });

    it("invite un joueur", async () => {
      const invitation = {
        id: "8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e",
        createdAt: "2026-12-05T09:12:03.250Z",
        player: HUGO,
      };
      fetchMock.mockResolvedValue(jsonResponse(201, { invitation }));

      expect(await client.inviteToTeam(HUGO.id)).toEqual(invitation);
      const { url, init } = request();
      expect(url).toBe(`${API}/api/teams/me/invitations`);
      expect(init).toMatchObject({ method: "POST", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ playerId: HUGO.id });
    });

    it("accepte une invitation sans corps ni Content-Type", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { team: { ...MY_TEAM, myRole: "member" } }),
      );

      const team = await client.acceptTeamInvitation(INVITATION_ID);

      expect(team.myRole).toBe("member");
      expect(request()).toEqual({
        url: `${API}/api/teams/invitations/${INVITATION_ID}/accept`,
        init: { method: "POST", headers: AUTH_ONLY },
      });
    });

    it.each<[string, (api: ApiClient) => Promise<void>, string, string]>([
      [
        "annule une invitation",
        (api) => api.cancelTeamInvitation("invitation 1"),
        "DELETE",
        "/api/teams/me/invitations/invitation%201",
      ],
      [
        "refuse une invitation",
        (api) => api.declineTeamInvitation(INVITATION_ID),
        "POST",
        `/api/teams/invitations/${INVITATION_ID}/decline`,
      ],
      [
        "retire un membre",
        (api) => api.removeTeamMember(HUGO.id),
        "DELETE",
        `/api/teams/me/members/${HUGO.id}`,
      ],
      [
        "quitte l'équipe",
        (api) => api.leaveTeam(),
        "DELETE",
        "/api/teams/me/membership",
      ],
    ])("%s (204, sans corps)", async (_cas, call, method, path) => {
      fetchMock.mockResolvedValue(emptyResponse());

      await expect(call(client)).resolves.toBeUndefined();
      expect(request()).toEqual({
        url: `${API}${path}`,
        init: { method, headers: AUTH_ONLY },
      });
    });

    it("transmet le rôle de capitaine", async () => {
      fetchMock.mockResolvedValue(emptyResponse());

      await client.transferTeamCaptaincy(HUGO.id);

      const { url, init } = request();
      expect(url).toBe(`${API}/api/teams/me/captain`);
      expect(init).toMatchObject({ method: "PUT", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ playerId: HUGO.id });
    });

    it("cherche une équipe adverse par son nom", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          teams: [RAPIDES, { ...RAPIDES, id: "c", sport: "row" }],
        }),
      );

      expect(await client.searchTeams("  Club des  ")).toEqual({
        teams: [RAPIDES],
        hasMore: false,
      });
      expect(request().url).toBe(`${API}/api/teams?search=Club+des`);
    });
  });

  describe("duels", () => {
    it("liste les duels sans recopier de sélection et écarte un statut inconnu", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          duels: [
            PREPARING_DETAIL,
            { ...PREPARING_DUEL, id: "autre", status: "paused" },
          ],
        }),
      );

      expect(await client.getDuels()).toEqual([PREPARING_DUEL]);
      expect(request().url).toBe(`${API}/api/duels`);
    });

    it("propose un duel sans transmettre de champ hors contrat", async () => {
      const proposed = {
        ...PREPARING_DUEL,
        status: "proposed",
        answeredAt: null,
        pendingUntil: "2026-12-03T17:20:41.000Z",
        lineup: [],
      };
      fetchMock.mockResolvedValue(jsonResponse(201, { duel: proposed }));
      const form = {
        opponentTeamId: RAPIDES_ID,
        sport: "run" as const,
        participantCount: 1,
        opponentName: "Club des Rapides",
      };

      expect(await client.proposeDuel(form)).toEqual(proposed);
      const { url, init } = request();
      expect(url).toBe(`${API}/api/duels`);
      expect(init).toMatchObject({ method: "POST", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({
        opponentTeamId: RAPIDES_ID,
        sport: "run",
        participantCount: 1,
      });
    });

    it("lit le détail d'un duel, identifiant demandé en majuscules compris", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { duel: PREPARING_DETAIL }),
      );

      expect(await client.getDuel(DUEL_ID.toUpperCase())).toEqual(
        PREPARING_DETAIL,
      );
      expect(request().url).toBe(`${API}/api/duels/${DUEL_ID.toUpperCase()}`);
    });

    it("refuse le détail d'un autre duel ou sans sélection", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, {
          duel: {
            ...PREPARING_DETAIL,
            id: "11111111-1111-4111-8111-111111111111",
          },
        }),
      );
      await expect(client.getDuel(DUEL_ID)).rejects.toThrow(
        "Réponse de duel invalide.",
      );

      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { duel: PREPARING_DUEL }),
      );
      await expect(client.getDuel(DUEL_ID)).rejects.toThrow(
        "Réponse de duel invalide.",
      );
    });

    it("transmet le 404 d'un duel inaccessible", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(404, { error: "Duel introuvable." }),
      );

      await expect(client.getDuel(DUEL_ID)).rejects.toEqual(
        new ApiError("Duel introuvable.", 404),
      );
    });

    it("répond à un duel proposé", async () => {
      const declined = {
        ...PREPARING_DETAIL,
        status: "declined",
        pendingUntil: null,
        finishedAt: PREPARING_DUEL.answeredAt,
      };
      fetchMock.mockResolvedValue(jsonResponse(200, { duel: declined }));

      expect((await client.answerDuel(DUEL_ID, false)).status).toBe("declined");
      const { url, init } = request();
      expect(url).toBe(`${API}/api/duels/${DUEL_ID}/answer`);
      expect(init).toMatchObject({ method: "PUT", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ accept: false });
    });

    it("remplace la sélection de mon côté", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { duel: PREPARING_DETAIL }),
      );

      await client.selectDuelParticipants(DUEL_ID, [LEA.id]);

      const { url, init } = request();
      expect(url).toBe(`${API}/api/duels/${DUEL_ID}/selection`);
      expect(init).toMatchObject({ method: "PUT", headers: JSON_HEADERS });
      expect(JSON.parse(init.body)).toEqual({ playerIds: [LEA.id] });
    });

    it("confirme ma participation sans corps ; la réponse peut être le départ", async () => {
      const started = {
        ...PREPARING_DETAIL,
        status: "active",
        pendingUntil: null,
        startsAt: "2026-12-03T19:45:10.250Z",
        competitionEndsAt: "2026-12-10T19:45:10.250Z",
        syncEndsAt: "2026-12-11T19:45:10.250Z",
        myTeam: {
          ...PREPARING_DUEL.myTeam,
          confirmedCount: 1,
          distanceMeters: 0,
        },
        opponent: { ...PREPARING_DUEL.opponent, distanceMeters: 0 },
        me: { ...PREPARING_DUEL.me, confirmed: true, contributionMeters: 0 },
        lineup: [{ player: LEA, confirmed: true }],
      };
      fetchMock.mockResolvedValue(jsonResponse(200, { duel: started }));

      expect(await client.confirmDuelParticipation(DUEL_ID)).toEqual(started);
      expect(request()).toEqual({
        url: `${API}/api/duels/${DUEL_ID}/confirmation`,
        init: { method: "PUT", headers: AUTH_ONLY },
      });
    });

    it.each<[string, (api: ApiClient) => Promise<unknown>, string]>([
      [
        "retire ma confirmation",
        (api) => api.withdrawDuelConfirmation(DUEL_ID),
        `/api/duels/${DUEL_ID}/confirmation`,
      ],
      [
        "annule le duel",
        (api) => api.cancelDuel(DUEL_ID),
        `/api/duels/${DUEL_ID}`,
      ],
    ])("%s par un DELETE sans corps", async (_cas, call, path) => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { duel: PREPARING_DETAIL }),
      );

      expect(await call(client)).toEqual(PREPARING_DETAIL);
      expect(request()).toEqual({
        url: `${API}${path}`,
        init: { method: "DELETE", headers: AUTH_ONLY },
      });
    });

    it("transmet un refus de duel avec son code", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(409, {
          code: "NOT_SELECTED",
          error: "Tu ne fais pas partie de la sélection de ce duel.",
        }),
      );

      await expect(client.confirmDuelParticipation(DUEL_ID)).rejects.toEqual(
        new ApiError(
          "Tu ne fais pas partie de la sélection de ce duel.",
          409,
          "NOT_SELECTED",
        ),
      );
    });
  });
});
