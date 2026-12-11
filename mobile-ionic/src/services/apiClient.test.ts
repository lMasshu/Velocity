import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityAlreadyImportedError, ApiClient, ApiError } from "./apiClient";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const PLAYER = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "Lucas_Run",
  email: "lucas@example.com",
  level: 3,
  experience: 2500,
  createdAt: "2026-11-01T08:00:00Z",
  hasPassword: true,
  googleLinked: false,
};

const RUN = {
  activityType: "run" as const,
  startedAt: "2026-11-07T10:00:00Z",
  endedAt: "2026-11-07T10:30:00Z",
  durationSeconds: 1800,
  distanceMeters: 5000,
  coordinates: [] as [number, number][],
};

describe("ApiClient", () => {
  let client: ApiClient;
  const originalFetch = global.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = new ApiClient("http://test-api:3000");
    fetchMock = vi.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("lit l'état « Vu » de mes messages et refuse une valeur qui n'est pas booléenne", async () => {
    client.setAuthToken("jwt");
    const message = {
      id: "m1",
      senderId: PLAYER.id,
      text: "Tu viens ?",
      createdAt: "2026-12-09T18:19:00.000Z",
    };
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        messages: [
          { ...message, seen: true },
          { ...message, id: "m2" },
        ],
        nextCursor: null,
      }),
    );
    // Une API antérieure ne renvoie ni modification, ni suppression, ni citation.
    const legacy = { editedAt: null, deleted: false, replyTo: null };
    expect(await client.getPrivateMessages("lea")).toEqual({
      messages: [
        { ...message, ...legacy, seen: true },
        { ...message, ...legacy, id: "m2" },
      ],
      nextCursor: null,
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        messages: [{ ...message, seen: "oui" }],
        nextCursor: null,
      }),
    );
    await expect(client.getPrivateMessages("lea")).rejects.toThrow();
  });

  it("checks server health", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, { status: "ok", service: "velocity-api" }),
    );

    const health = await client.checkHealth();
    expect(health.status).toBe("ok");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test-api:3000/health",
      expect.objectContaining({ method: "GET" }),
    );
  });

  describe("authentification", () => {
    it("inscrit un joueur et renvoie la session", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(201, { token: "jwt", player: PLAYER }),
      );

      const session = await client.register({
        email: "lucas@example.com",
        password: "mot-de-passe",
        username: "Lucas_Run",
      });

      expect(session).toEqual({ token: "jwt", player: PLAYER });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("http://test-api:3000/api/auth/register");
      expect(JSON.parse(init.body)).toEqual({
        email: "lucas@example.com",
        password: "mot-de-passe",
        username: "Lucas_Run",
      });
    });

    it("connecte par e-mail et par Google", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(200, { token: "jwt", player: PLAYER }),
      );

      await client.login("lucas@example.com", "mot-de-passe");
      await client.loginWithGoogle("id-token-auth0");

      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://test-api:3000/api/auth/login",
      );
      expect(fetchMock.mock.calls[1][0]).toBe(
        "http://test-api:3000/api/auth/google",
      );
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
        idToken: "id-token-auth0",
      });
    });

    it("transmet le message d'erreur de l'API (identifiants, doublon)", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(401, { error: "E-mail ou mot de passe incorrect" }),
      );
      await expect(client.login("a@b.c", "x")).rejects.toEqual(
        new ApiError("E-mail ou mot de passe incorrect", 401),
      );

      fetchMock.mockResolvedValue(
        jsonResponse(409, { error: "Un compte existe déjà avec cet e-mail" }),
      );
      await expect(
        client.register({ email: "a@b.c", password: "x", username: "abc" }),
      ).rejects.toMatchObject({
        status: 409,
        message: "Un compte existe déjà avec cet e-mail",
      });
    });

    it("n'appelle pas le gestionnaire de session expirée pour un login refusé", async () => {
      const onUnauthorized = vi.fn();
      client.onUnauthorized(onUnauthorized);
      fetchMock.mockResolvedValue(jsonResponse(401, { error: "non" }));

      await expect(client.login("a@b.c", "x")).rejects.toBeInstanceOf(ApiError);
      expect(onUnauthorized).not.toHaveBeenCalled();
    });
  });

  describe("requêtes authentifiées", () => {
    it("joint le jeton de session à chaque requête", async () => {
      client.setAuthToken("session-token");
      fetchMock.mockResolvedValue(jsonResponse(200, PLAYER));

      await client.getCurrentPlayer();

      expect(fetchMock).toHaveBeenCalledWith(
        "http://test-api:3000/api/players/me",
        expect.objectContaining({
          method: "GET",
          headers: { Authorization: "Bearer session-token" },
        }),
      );
    });

    it("n'envoie plus de jeton après la déconnexion", async () => {
      client.setAuthToken("session-token");
      client.setAuthToken(undefined);
      fetchMock.mockResolvedValue(jsonResponse(200, { activities: [] }));

      await client.getPlayerActivities();

      expect(fetchMock.mock.calls[0][1].headers).toEqual({});
    });

    it("signale une session expirée (401) puis lève l'erreur", async () => {
      const onUnauthorized = vi.fn();
      client.onUnauthorized(onUnauthorized);
      fetchMock.mockResolvedValue(
        jsonResponse(401, { error: "Authentification requise" }),
      );

      await expect(client.getPlayerActivities()).rejects.toMatchObject({
        status: 401,
      });
      expect(onUnauthorized).toHaveBeenCalledOnce();
    });
  });

  it("posts a completed activity to /api/activities and returns XP results", async () => {
    client.setAuthToken("session-token");
    fetchMock.mockResolvedValue(
      jsonResponse(201, {
        activityId: "act-123",
        xpEarned: 500,
        newLevel: 2,
        levelUp: true,
        totalExperience: 1320,
      }),
    );

    const result = await client.saveActivity({
      ...RUN,
      elevationGainMeters: 25,
    });

    expect(result.activityId).toBe("act-123");
    expect(result.xpEarned).toBe(500);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://test-api:3000/api/activities",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer session-token",
        },
      }),
    );
  });

  it("throws a descriptive error when server returns an anti-cheat rejection", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, {
        error: "Excessive speed: 85 km/h exceeds maximum limit",
      }),
    );

    await expect(client.saveActivity(RUN)).rejects.toThrow(/Excessive speed/);
  });

  it("distingue une séance de montre déjà importée (409)", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(409, {
        error: "Activity already imported",
        activityId: "act-1",
      }),
    );

    await expect(client.saveActivity(RUN)).rejects.toEqual(
      new ActivityAlreadyImportedError("act-1"),
    );
  });

  it("demande les résumés d'une période avec des bornes ISO", async () => {
    client.setAuthToken("session-token");
    fetchMock.mockResolvedValue(
      jsonResponse(200, { activities: [{ id: "act-1" }] }),
    );

    const summaries = await client.getActivitySummaries(
      new Date("2026-11-15T23:00:00.000Z"),
      new Date("2026-11-22T23:00:00.000Z"),
    );

    expect(summaries).toEqual([{ id: "act-1" }]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://test-api:3000/api/activities/me/summary?from=2026-11-15T23%3A00%3A00.000Z&to=2026-11-22T23%3A00%3A00.000Z",
    );
  });

  it("fetches player activities from /api/activities/me", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        activities: [{ id: "act-1", distanceMeters: 5200 }],
      }),
    );

    const activities = await client.getPlayerActivities();

    expect(activities).toHaveLength(1);
    expect(activities[0].distanceMeters).toBe(5200);
  });

  describe("suggestions d'amis", () => {
    const joueur = {
      id: "22222222-2222-4222-8222-222222222222",
      username: "Lea_Trail",
      level: 4,
      experience: 3000,
      createdAt: "2026-11-01T08:00:00Z",
      avatarUrl: null,
    };

    it("garde les suggestions valides et écarte les incomplètes ou inconnues", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          hasGpsActivity: false,
          suggestions: [
            { ...joueur, reason: "follows-you" },
            { ...joueur, id: "b", reason: "main-zone", activityCount: 2 },
            {
              ...joueur,
              id: "c",
              reason: "mutual-friends",
              mutualCount: 2,
              viaUsername: "Hugo",
            },
            { ...joueur, id: "d", reason: "mutual-friends", mutualCount: 2 },
            { ...joueur, id: "e", reason: "last-zone", activityCount: "2" },
            { ...joueur, id: "f", reason: "same-club" },
            { id: "g", reason: "follows-you" },
            null,
          ],
        }),
      );

      const result = await client.getFriendSuggestions();

      expect(result.hasGpsActivity).toBe(false);
      expect(result.suggestions.map((s) => s.id)).toEqual([
        joueur.id,
        "b",
        "c",
      ]);
    });

    it("ne conclut pas à l'absence de sortie GPS face à une API plus ancienne", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(jsonResponse(200, { suggestions: "?" }));

      expect(await client.getFriendSuggestions()).toEqual({
        suggestions: [],
        hasGpsActivity: true,
      });
    });
  });

  describe("bibliothèque de parcours", () => {
    const route = {
      id: "44444444-4444-4444-8444-444444444444",
      activityType: "run",
      name: null,
      source: "community",
      // Réponse de l'API depuis #120 : morceaux visibles, et plus long morceau pour les
      // versions antérieures de l'application.
      trace: [
        [
          [4.83, 45.75],
          [4.84, 45.76],
        ],
      ],
      coordinates: [
        [4.83, 45.75],
        [4.84, 45.76],
      ],
      distanceMeters: 5000,
      elevationGainMeters: 40,
      medianDurationSeconds: 1800,
      isLoop: true,
      playerCount: 3,
      completionCount: 4,
      difficulty: "easy",
      distanceFromOriginMeters: 900,
    };

    it("envoie position, rayon et sport, et écarte un parcours incomplet", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, { routes: [route, { ...route, id: 3 }] }),
      );

      const routes = await client.getLibraryRoutes({
        latitude: 45.75,
        longitude: 4.83,
        radiusKm: 25,
        sport: "mtb",
      });

      expect(routes).toEqual([route]);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toMatch(
        /\/api\/routes\?lat=45\.75&lng=4\.83&radiusKm=25&sport=mtb$/,
      );
      expect(init.headers.Authorization).toBe("Bearer jwt");
    });

    it("sans sport, n'envoie pas de filtre ; fiche invalide refusée", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValueOnce(jsonResponse(200, { routes: [] }));
      await client.getLibraryRoutes({
        latitude: 45.75,
        longitude: 4.83,
        radiusKm: 10,
        sport: null,
      });
      expect(fetchMock.mock.calls[0][0]).not.toContain("sport=");

      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { ...route, id: "autre" }),
      );
      await expect(client.getLibraryRoute(route.id)).rejects.toThrow(
        "Données de parcours invalides.",
      );
      fetchMock.mockResolvedValueOnce(
        jsonResponse(404, { error: "Parcours introuvable." }),
      );
      await expect(client.getLibraryRoute(route.id)).rejects.toMatchObject({
        status: 404,
      });
    });

    it("demande l'aperçu, publie et retire un parcours (#203)", async () => {
      client.setAuthToken("jwt");
      const activityId = "55555555-5555-4555-8555-555555555555";
      fetchMock.mockResolvedValueOnce(
        jsonResponse(200, { trace: route.trace }),
      );
      expect(await client.getRoutePreview(activityId, 50)).toEqual(route.trace);
      expect(fetchMock.mock.calls[0][0]).toMatch(
        new RegExp(
          `/api/activities/${activityId}/route-preview\\?maskMeters=50$`,
        ),
      );

      fetchMock.mockResolvedValueOnce(jsonResponse(200, { trace: [] }));
      await expect(client.getRoutePreview(activityId, 200)).rejects.toThrow(
        "Aperçu du parcours invalide.",
      );

      fetchMock.mockResolvedValueOnce(
        jsonResponse(422, {
          error: "Il resterait moins de 200 m visibles.",
          code: "ROUTE_TOO_SHORT_VISIBLE",
        }),
      );
      await expect(
        client.getRoutePreview(activityId, 200),
      ).rejects.toMatchObject({
        status: 422,
        message: "Il resterait moins de 200 m visibles.",
      });

      fetchMock.mockResolvedValueOnce(jsonResponse(201, { id: route.id }));
      expect(await client.publishRoute(activityId, "Boucle du parc", 0)).toBe(
        route.id,
      );
      const [url, init] = fetchMock.mock.calls[3];
      expect(url).toMatch(/\/api\/routes$/);
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({
        activityId,
        name: "Boucle du parc",
        maskMeters: 0,
      });

      fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await client.removeLibraryRoute(route.id);
      const [removeUrl, removeInit] = fetchMock.mock.calls[4];
      expect(removeUrl).toMatch(new RegExp(`/api/routes/${route.id}$`));
      expect(removeInit.method).toBe("DELETE");
    });
  });

  describe("profil d'un joueur", () => {
    const joueur = {
      id: "33333333-3333-4333-8333-333333333333",
      username: "Nina",
      level: 5,
      experience: 4200,
      createdAt: "2026-10-01T08:00:00Z",
      accountVisibility: "private",
    };

    it("accepte l'en-tête seul d'un compte privé vu par un non-ami", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          player: joueur,
          following: true,
          followsMe: false,
          restricted: true,
          teamName: "Ennemis",
        }),
      );

      expect(await client.getFriendProfile(joueur.id)).toEqual({
        player: joueur,
        following: true,
        followsMe: false,
        restricted: true,
      });
    });

    it("conserve l’équipe d'un profil complet", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          player: joueur,
          following: true,
          followsMe: true,
          followerCount: 1,
          followingCount: 1,
          activitySummary: null,
          teamName: "Ennemis",
        }),
      );

      expect(await client.getFriendProfile(joueur.id)).toMatchObject({
        teamName: "Ennemis",
      });
    });

    it("exige les compteurs et le bilan d'un profil complet", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, { player: joueur, following: true, followsMe: true }),
      );

      await expect(client.getFriendProfile(joueur.id)).rejects.toThrow(
        "Réponse de profil invalide.",
      );
    });
  });

  describe("trophées d'un joueur", () => {
    const trophee = {
      id: "trail-climb-500",
      name: "Chèvre des montagnes",
      description: "Gravir 500 m de D+ en une sortie trail.",
      rarity: "rare",
      sport: "trail",
    };
    const exploits = {
      longestDistance: { sport: "bike", value: 52300 },
      biggestClimb: null,
      bestWeeklyStreak: 3,
      questsCompleted: 0,
    };

    it("garde les trophées valides et ramène une rareté inconnue à Commune", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          collectionSize: 42,
          exploits,
          trophies: [
            trophee,
            { ...trophee, id: "mythique", rarity: "mythic", sport: null },
            { ...trophee, id: "sans-nom", name: 3 },
            null,
          ],
        }),
      );

      const result = await client.getFriendAchievements("lea");

      expect(fetchMock).toHaveBeenCalledWith(
        "http://test-api:3000/api/friends/lea/achievements",
        expect.objectContaining({ method: "GET" }),
      );
      expect(result).toEqual({
        collectionSize: 42,
        exploits,
        trophies: [
          trophee,
          { ...trophee, id: "mythique", rarity: "common", sport: null },
        ],
      });
    });

    it("rejette des exploits illisibles", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          collectionSize: 42,
          trophies: [],
          exploits: { ...exploits, longestDistance: { sport: "bike" } },
        }),
      );

      await expect(client.getFriendAchievements("lea")).rejects.toThrow(
        "Réponse de trophées invalide.",
      );
    });

    it("signale un profil dont les trophées sont réservés", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(403, { error: "Trophées réservés aux abonnés." }),
      );

      await expect(client.getFriendAchievements("lea")).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe("fil des activités des amis", () => {
    const joueur = {
      id: "44444444-4444-4444-8444-444444444444",
      username: "Lea_Trail",
      level: 4,
      experience: 3000,
      createdAt: "2026-11-01T08:00:00Z",
      avatarUrl: null,
    };
    const sortie = {
      id: "act-1",
      player: joueur,
      activityType: "run",
      startedAt: "2026-11-20T07:30:00.000Z",
      durationSeconds: 1800,
      distanceMeters: 5000,
      elevationGainMeters: 40,
    };

    it("garde les sorties lisibles, avec leur vignette si elle est valide", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          activities: [
            sortie,
            {
              ...sortie,
              id: "avec-vignette",
              trace: [
                [
                  [2.29, 49.89],
                  [2.3, 49.9],
                ],
              ],
            },
            { ...sortie, id: "vignette-illisible", trace: [[["2.3", 49]]] },
            { ...sortie, id: "sport-inconnu", activityType: "row" },
            { ...sortie, id: "sans-joueur", player: null },
            { ...sortie, id: "duree-texte", durationSeconds: "1" },
            null,
          ],
        }),
      );

      const feed = await client.getFriendsActivities(10);

      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://test-api:3000/api/friends/activities?limit=10",
      );
      expect(feed).toEqual([
        { ...sortie, trace: null },
        {
          ...sortie,
          id: "avec-vignette",
          trace: [
            [
              [2.29, 49.89],
              [2.3, 49.9],
            ],
          ],
        },
        { ...sortie, id: "vignette-illisible", trace: null },
      ]);
    });

    it("refuse un fil illisible", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(jsonResponse(200, { activities: "?" }));

      await expect(client.getFriendsActivities()).rejects.toThrow(
        "Fil d’activités invalide.",
      );
    });
  });

  describe("détail d’une sortie d’ami", () => {
    const joueur = {
      id: "55555555-5555-4555-8555-555555555555",
      username: "Nina",
      level: 5,
      experience: 4200,
      createdAt: "2026-10-01T08:00:00Z",
      avatarUrl: null,
      accountVisibility: "private",
    };
    const sortie = {
      id: "66666666-6666-4666-8666-666666666666",
      activityType: "run",
      startedAt: "2026-11-20T07:30:00.000Z",
      endedAt: "2026-11-20T08:32:00.000Z",
      durationSeconds: 3600,
      distanceMeters: 10000,
      elevationGainMeters: 120,
      elapsedSeconds: 3720,
      origin: "phone",
      deviceName: null,
      xpEarned: 50,
      series: [
        [
          [0, 0, 31.2, 2.8, null, null],
          [8, 25.1, 31.5, null, null, null],
        ],
        [
          [8, 25.1, 31.5, 3.1, null, null],
          [16, 50.1, null, 3.02, null, null],
        ],
      ],
    };
    const detail = { player: joueur, activity: sortie };

    const respond = (body: unknown) => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(jsonResponse(200, body));
    };

    it("lit la sortie d’un ami et sa série sans positions", async () => {
      respond(detail);
      const controller = new AbortController();

      const result = await client.getFriendActivity(
        joueur.id,
        sortie.id,
        controller.signal,
      );

      expect(result).toEqual(detail);
      expect(fetchMock).toHaveBeenCalledWith(
        `http://test-api:3000/api/friends/${joueur.id}/activities/${sortie.id}`,
        expect.objectContaining({ method: "GET", signal: controller.signal }),
      );
    });

    it("accepte une sortie de montre sans GPS ni XP", async () => {
      const montre = {
        ...sortie,
        origin: "watch",
        deviceName: "Garmin",
        xpEarned: null,
        series: [],
      };
      respond({ player: joueur, activity: montre });

      expect(await client.getFriendActivity(joueur.id, sortie.id)).toEqual({
        player: joueur,
        activity: montre,
      });
    });

    const invalidSeries: [string, unknown][] = [
      ["un point de cinq valeurs", [[[0, 0, null, null, null]]]],
      ["une distance absente", [[[0, null, null, null, null, null]]]],
      ["une latitude hors bornes", [[[0, 0, null, null, 2.3, 91]]]],
      ["une position à moitié absente", [[[0, 0, null, null, 2.3, null]]]],
      ["une vitesse négative", [[[0, 0, null, -1, null, null]]]],
      ["une altitude en texte", [[[0, 0, "31", null, null, null]]]],
      [
        "un temps qui recule d’une portion à l’autre",
        [
          [
            [0, 0, null, null, null, null],
            [10, 5, null, null, null, null],
          ],
          [[9, 5, null, null, null, null]],
        ],
      ],
      ["un temps négatif", [[[-1, 0, null, null, null, null]]]],
      [
        "une distance qui recule",
        [
          [
            [0, 10, null, null, null, null],
            [1, 5, null, null, null, null],
          ],
        ],
      ],
      ["une portion qui n’est pas une liste", [{}]],
    ];

    it.each(invalidSeries)("refuse une série avec %s", async (_cas, series) => {
      respond({ player: joueur, activity: { ...sortie, series } });

      await expect(
        client.getFriendActivity(joueur.id, sortie.id),
      ).rejects.toThrow("Données de sortie invalides.");
    });

    const invalidFields: [string, Record<string, unknown>][] = [
      ["une autre sortie", { id: "77777777-7777-4777-8777-777777777777" }],
      ["une origine inconnue", { origin: "tablet" }],
      ["un sport inconnu", { activityType: "row" }],
      ["une XP en texte", { xpEarned: "50" }],
      ["un nom de montre illisible", { deviceName: 3 }],
      ["une durée écoulée négative", { elapsedSeconds: -1 }],
      ["une date de fin illisible", { endedAt: "demain" }],
    ];

    it.each(invalidFields)("refuse %s", async (_cas, fields) => {
      respond({ player: joueur, activity: { ...sortie, ...fields } });

      await expect(
        client.getFriendActivity(joueur.id, sortie.id),
      ).rejects.toThrow("Données de sortie invalides.");
    });

    it("accepte des identifiants demandés en majuscules : l’API les renvoie en minuscules", async () => {
      const amie = { ...joueur, id: "a5b5c5d5-5555-4555-8555-5555555eabcd" };
      const course = { ...sortie, id: "c6d6e6f6-6666-4666-8666-6666666fabcd" };
      respond({ player: amie, activity: course });

      const result = await client.getFriendActivity(
        amie.id.toUpperCase(),
        course.id.toUpperCase(),
      );

      expect(result).toEqual({ player: amie, activity: course });
      expect(fetchMock.mock.calls[0][0]).toBe(
        `http://test-api:3000/api/friends/${amie.id.toUpperCase()}/activities/${course.id.toUpperCase()}`,
      );
    });

    it("refuse la sortie d’un autre joueur que celui demandé", async () => {
      respond({ player: { ...joueur, id: "autre" }, activity: sortie });

      await expect(
        client.getFriendActivity(joueur.id, sortie.id),
      ).rejects.toThrow("Données de sortie invalides.");
    });

    it("transmet le refus de l’API", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(404, { error: "Sortie introuvable." }),
      );

      await expect(
        client.getFriendActivity(joueur.id, sortie.id),
      ).rejects.toEqual(new ApiError("Sortie introuvable.", 404));
    });
  });

  describe("carte des sorties (#120)", () => {
    it("envoie le réglage choisi et renvoie celui enregistré", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          id: "joueur-1",
          username: "Lucas_Run",
          trackVisibility: "followers",
          trackMaskMeters: 1000,
        }),
      );

      expect(
        await client.updateTrackPrivacy({
          visibility: "followers",
          maskMeters: 500,
        }),
      ).toEqual({ visibility: "followers", maskMeters: 1000 });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("http://test-api:3000/api/players/me/track-privacy");
      expect(init).toMatchObject({
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer jwt",
        },
      });
      expect(JSON.parse(init.body)).toEqual({
        visibility: "followers",
        maskMeters: 500,
      });
    });

    it("refuse une réponse illisible", async () => {
      client.setAuthToken("jwt");
      for (const body of [
        { trackVisibility: "followers", trackMaskMeters: 300 },
        { trackVisibility: "friends", trackMaskMeters: 200 },
        { trackMaskMeters: 200 },
      ]) {
        fetchMock.mockResolvedValueOnce(jsonResponse(200, body));

        await expect(
          client.updateTrackPrivacy({ visibility: "owner", maskMeters: 200 }),
        ).rejects.toThrow("Réglage de la carte invalide.");
      }
    });

    it("transmet le refus de l’API", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(400, { error: "Réglage de la carte invalide." }),
      );

      await expect(
        client.updateTrackPrivacy({ visibility: "owner", maskMeters: 200 }),
      ).rejects.toEqual(new ApiError("Réglage de la carte invalide.", 400));
    });
  });

  describe("réglage « Vu » (#222)", () => {
    it("envoie le choix et renvoie le réglage enregistré", async () => {
      client.setAuthToken("jwt");
      fetchMock.mockResolvedValue(
        jsonResponse(200, { id: "joueur-1", readReceipts: false }),
      );

      expect(await client.updateReadReceipts(false)).toBe(false);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("http://test-api:3000/api/players/me/read-receipts");
      expect(init).toMatchObject({ method: "PUT" });
      expect(JSON.parse(init.body)).toEqual({ readReceipts: false });
    });

    it("refuse une réponse sans réglage booléen", async () => {
      client.setAuthToken("jwt");
      for (const body of [{ readReceipts: "false" }, { id: "joueur-1" }]) {
        fetchMock.mockResolvedValueOnce(jsonResponse(200, body));

        await expect(client.updateReadReceipts(true)).rejects.toThrow(
          "Réglage « Vu » invalide.",
        );
      }
    });
  });
});
