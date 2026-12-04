import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityDetail from "./ActivityDetail";
import type { ActivityRecording } from "../data/activityRecording";
import {
  maskSeries,
  roundSeries,
  seriesFromRecording,
  traceEnds,
} from "../services/activitySeries";
import {
  apiClient,
  ApiError,
  type ActivityDto,
  type FriendActivityDetailDto,
  type PublicPlayerDto,
} from "../services/apiClient";
import * as outbox from "../services/workoutOutbox";
import { TEST_PLAYER, withAuth } from "../test/authTestUtils";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("@ionic/react", async (load) => ({
  ...(await load<typeof import("@ionic/react")>()),
  useIonRouter: () => ({ push }),
}));

const START_MS = Date.UTC(2026, 10, 18, 7, 0, 0);

/** Environ 28,6 m vers l'est à cette latitude. */
const STEP_DEGREES = 0.0004;

const indices = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => from + index);

/**
 * Course de 3,09 km vers l'est : 60 relevés, une pause de 2 min, puis 50 relevés. Une
 * côte de 24 m dans la première partie, une descente de 24 m dans la seconde.
 */
function runRecording(): ActivityRecording {
  const samples = indices(0, 110).map((index) => {
    const resumed = index >= 60;
    return {
      latitude: 49.8941,
      longitude: 2.2958 + index * STEP_DEGREES,
      timestampMs: START_MS + index * 10_000 + (resumed ? 120_000 : 0),
      altitudeMeters: resumed
        ? Math.max(30, 54 - (index - 60))
        : 30 + Math.min(index, 24),
      horizontalAccuracyMeters: 5,
      speedMetersPerSecond: 2.9,
      speedSource: "native" as const,
      source: "gps" as const,
    };
  });
  return {
    version: 1,
    requestedIntervalMs: 1000,
    samples,
    events: [],
    segments: [
      { sampleIndices: indices(0, 60), reason: "start" },
      { sampleIndices: indices(60, 110), reason: "resume" },
    ],
    activeDurationMs: 1_080_000,
    elapsedDurationMs: 1_210_000,
  };
}

const recording = runRecording();
const coordinates = recording.samples.map((sample): [number, number] => [
  sample.longitude,
  sample.latitude,
]);

const run: ActivityDto = {
  id: "sortie-course",
  playerId: TEST_PLAYER.id,
  activityType: "run",
  startedAt: new Date(START_MS).toISOString(),
  endedAt: new Date(START_MS + 1_210_000).toISOString(),
  createdAt: new Date(START_MS + 1_210_000).toISOString(),
  durationSeconds: 1080,
  distanceMeters: 3093,
  elevationGainMeters: 24,
  coordinates,
  recording,
  xpEarned: 31,
  privacyRadiusMeters: 200,
};

/** Ce que l'appareil garde d'une sortie envoyée : le résumé, sans tracé. */
const localSummary: ActivityDto = {
  ...run,
  coordinates: [],
  recording: undefined,
  xpEarned: undefined,
  privacyRadiusMeters: undefined,
  pendingSync: false,
};

const ride: ActivityDto = {
  id: "velo-42",
  playerId: TEST_PLAYER.id,
  activityType: "bike",
  startedAt: "2026-11-17T08:00:00Z",
  endedAt: "2026-11-17T08:30:00Z",
  createdAt: "2026-11-17T08:30:00Z",
  durationSeconds: 1800,
  distanceMeters: 10000,
  elevationGainMeters: 40,
  coordinates: [
    [2, 49],
    [2.1, 49.1],
  ],
};

const swim: ActivityDto = {
  ...ride,
  id: "sortie-piscine",
  activityType: "swim",
  distanceMeters: 750,
  elevationGainMeters: 0,
  coordinates: [],
  external: { source: "apple-health", id: "nage", deviceName: "Apple Watch" },
};

const FRIEND: PublicPlayerDto = {
  id: "22222222-2222-4222-8222-222222222222",
  username: "Léa_Trail_Club_Amiens_Métropole_Hauts-de-France",
  level: 7,
  experience: 4200,
  createdAt: "2026-01-01T00:00:00.000Z",
  avatarUrl: null,
};

const FRIEND_ACTIVITY_ID = "33333333-3333-4333-8333-333333333333";

/** La même course, telle que l'API la partage : positions masquées à 200 m, XP non partagée. */
const friendDetail: FriendActivityDetailDto = {
  player: FRIEND,
  activity: {
    id: FRIEND_ACTIVITY_ID,
    activityType: "run",
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    durationSeconds: 1080,
    distanceMeters: 3093,
    elevationGainMeters: 24,
    elapsedSeconds: 1210,
    origin: "phone",
    deviceName: null,
    xpEarned: null,
    privacyRadiusMeters: 200,
    series: roundSeries(
      maskSeries(seriesFromRecording(recording), traceEnds(coordinates), 200),
    ),
  },
};

const FRIEND_PATH = `/amis/${FRIEND.id}/activites/${FRIEND_ACTIVITY_ID}`;

function renderAt(path: string) {
  return render(
    withAuth(
      <MemoryRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        initialEntries={[path]}
      >
        <Routes>
          <Route path="/activites/:activityId" element={<ActivityDetail />} />
          <Route
            path="/amis/:playerId/activites/:activityId"
            element={<ActivityDetail />}
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

const statsSection = () =>
  screen.getByRole("region", { name: "Statistiques de la sortie" });

/** Valeur affichée sous un libellé, comme la lit Cypress : le dd qui suit le dt. */
function measure(label: string): string | null | undefined {
  const term = within(statsSection()).getByText(label, { selector: "dt" });
  const value = term.nextElementSibling;
  expect(value?.tagName).toBe("DD");
  return value?.textContent;
}

const traceMap = () => screen.getByRole("img", { name: "Tracé de la sortie" });

/** Vrai si le marqueur existe et que son centre tient dans le cadre du dessin (viewBox). */
function isInsideTraceFrame(selector: string): boolean {
  const marker = traceMap().querySelector(selector);
  const [, , width, height] = (traceMap().getAttribute("viewBox") ?? "")
    .split(" ")
    .map(Number);
  const x = Number(marker?.getAttribute("cx"));
  const y = Number(marker?.getAttribute("cy"));

  return x >= 0 && x <= width && y >= 0 && y <= height;
}

beforeEach(() => {
  push.mockReset();
  vi.spyOn(outbox, "getLocalActivity").mockResolvedValue(undefined);
  vi.spyOn(apiClient, "getActivity").mockResolvedValue(run);
  vi.spyOn(apiClient, "getStravaExport").mockResolvedValue({ state: "ready" });
  vi.spyOn(apiClient, "getFriendActivity").mockResolvedValue(friendDetail);
  vi.spyOn(apiClient, "updateActivityPrivacy").mockImplementation(
    async (_activityId, privacyRadiusMeters) => ({ privacyRadiusMeters }),
  );
});

afterEach(() => vi.restoreAllMocks());

describe("sortie du joueur connecté", () => {
  it("réunit toutes les portions sur une carte, puis chiffres, passages et efforts", async () => {
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Course à pied" }),
    ).toBeInTheDocument();
    expect(apiClient.getActivity).toHaveBeenCalledWith(
      "sortie-course",
      expect.any(AbortSignal),
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    // Une seule carte : les deux portions de part et d'autre de la pause, sans sélecteur.
    expect(
      screen.getAllByRole("img", { name: "Tracé de la sortie" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      traceMap().querySelectorAll(
        "g:not(.sq-activity-trace-hidden) > .sq-activity-trace-line",
      ),
    ).toHaveLength(2);
    expect(
      traceMap().querySelectorAll(
        ".sq-activity-trace-hidden > .sq-activity-trace-line",
      ),
    ).toHaveLength(2);
    // Toute la sortie tient dans le cadre : pointillés, départ et arrivée compris.
    expect(isInsideTraceFrame(".sq-activity-trace-start")).toBe(true);
    expect(isInsideTraceFrame(".sq-activity-trace-end")).toBe(true);
    expect(
      screen.getByText(
        "Pointillés : masqué pour tes amis (200 m autour du départ et de l'arrivée)",
      ),
    ).toBeInTheDocument();

    expect(measure("Distance")).toBe("3,09 km");
    expect(measure("Allure moyenne")).toBe("5'49\"/km");
    expect(measure("Temps actif")).toBe("18 min 00 s");
    expect(measure("Dénivelé positif")).toBe("24 m");
    expect(measure("Dénivelé négatif")).toBe("24 m");
    expect(measure("Temps écoulé")).toBe("20 min 10 s");
    expect(measure("Temps en pause")).toBe("2 min 10 s");
    expect(measure("Altitude minimale")).toBe("30 m");
    expect(measure("Altitude maximale")).toBe("54 m");
    expect(measure("Expérience")).toBe("+31 XP");

    expect(
      screen.getByRole("heading", { level: 2, name: "Profil de la sortie" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Passages par kilomètre" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Meilleurs efforts" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Confidentialité de la carte" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByLabelText("Options d’export de la sortie"),
    ).toBeInTheDocument();
  });

  it("redessine la partie masquée et sa légende quand le rayon change", async () => {
    renderAt("/activites/sortie-course");

    fireEvent.click(await screen.findByRole("radio", { name: "500 m" }));
    expect(apiClient.updateActivityPrivacy).toHaveBeenCalledWith(
      "sortie-course",
      500,
    );
    expect(
      await screen.findByText(
        "Pointillés : masqué pour tes amis (500 m autour du départ et de l'arrivée)",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Aucun" }));
    expect(apiClient.updateActivityPrivacy).toHaveBeenLastCalledWith(
      "sortie-course",
      0,
    );
    expect(
      await screen.findByText("Tes amis voient tout le tracé."),
    ).toBeInTheDocument();
    expect(traceMap().querySelector(".sq-activity-trace-hidden")).toBeNull();
  });

  it("suit le curseur des graphiques sur la carte, même dans la partie masquée", async () => {
    renderAt("/activites/sortie-course");

    const slider = await screen.findByRole("slider", {
      name: "Position sur la sortie",
    });
    expect(traceMap().querySelector(".sq-activity-trace-cursor")).toBeNull();

    fireEvent.keyDown(slider, { key: "Home" });
    expect(
      traceMap().querySelector(".sq-activity-trace-cursor"),
    ).not.toBeNull();
  });

  it("ouvre une sortie en attente sans réseau, sans export ni réglage actif", async () => {
    vi.mocked(outbox.getLocalActivity).mockResolvedValue({
      ...run,
      xpEarned: undefined,
      privacyRadiusMeters: undefined,
      pendingSync: true,
    });
    renderAt("/activites/sortie-course");

    const notice = await screen.findByText("En attente de synchronisation");
    expect(notice).toHaveAttribute("role", "status");
    expect(notice.closest("main")).not.toBeNull();
    expect(traceMap()).toBeInTheDocument();
    expect(
      screen.getByText(
        "Pointillés : masqué pour tes amis (200 m autour du départ et de l'arrivée)",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "500 m" })).toBeDisabled();
    expect(
      screen.getByText("Disponible une fois la sortie synchronisée."),
    ).toBeInTheDocument();
    expect(
      within(statsSection()).queryByText("Expérience"),
    ).not.toBeInTheDocument();
    expect(apiClient.getActivity).not.toHaveBeenCalled();
    expect(apiClient.getStravaExport).not.toHaveBeenCalled();
    expect(
      screen.queryByLabelText("Options d’export de la sortie"),
    ).not.toBeInTheDocument();
  });

  it("explique le refus d'une sortie, jamais envoyée : ni masquage pour les amis ni réglage", async () => {
    vi.mocked(outbox.getLocalActivity).mockResolvedValue({
      ...run,
      privacyRadiusMeters: undefined,
      syncRejection: "Cette séance a déjà été importée.",
    });
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByText(
        "Synchronisation refusée. Cette séance a déjà été importée.",
      ),
    ).toHaveAttribute("role", "status");
    expect(traceMap().querySelector(".sq-activity-trace-hidden")).toBeNull();
    expect(isInsideTraceFrame(".sq-activity-trace-start")).toBe(true);
    expect(isInsideTraceFrame(".sq-activity-trace-end")).toBe(true);
    expect(
      traceMap().closest("figure")?.querySelector("figcaption"),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Confidentialité de la carte" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(apiClient.getActivity).not.toHaveBeenCalled();
  });

  it("présente le résumé local quand le réseau manque, puis le détail complet", async () => {
    vi.mocked(outbox.getLocalActivity).mockResolvedValue(localSummary);
    vi.mocked(apiClient.getActivity).mockRejectedValueOnce(
      new TypeError("hors ligne"),
    );
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByText(
        "Résumé enregistré sur cet appareil. Le détail complet s'affichera quand la connexion reviendra.",
      ),
    ).toHaveAttribute("role", "status");
    expect(screen.queryByText(/Reconnecte-toi/)).not.toBeInTheDocument();
    expect(measure("Distance")).toBe("3,09 km");
    expect(
      screen.queryByRole("img", { name: "Tracé de la sortie" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Aucun tracé GPS disponible pour cette sortie."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Confidentialité de la carte" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Options d’export de la sortie"),
    ).not.toBeInTheDocument();

    // Le résumé reste affiché pendant le nouvel essai, que le bouton annonce.
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      screen.getByRole("button", { name: "Nouvel essai…" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(measure("Distance")).toBe("3,09 km");

    expect(
      await screen.findByRole("img", { name: "Tracé de la sortie" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Résumé enregistré/)).not.toBeInTheDocument();
    expect(measure("Expérience")).toBe("+31 XP");
  });

  it("ne présente pas un ancien résumé après un refus du serveur", async () => {
    vi.mocked(outbox.getLocalActivity).mockResolvedValue(localSummary);
    vi.mocked(apiClient.getActivity).mockRejectedValue(
      new ApiError("absente", 404),
    );
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Sortie introuvable",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Elle a peut-être été supprimée, ou elle n'est pas visible depuis ce compte.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("3,09")).not.toBeInTheDocument();
  });

  it("permet de recharger une fiche après une coupure réseau", async () => {
    vi.mocked(apiClient.getActivity).mockRejectedValueOnce(
      new TypeError("hors ligne"),
    );
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByText("Impossible de charger cette sortie."),
    ).toHaveAttribute("role", "alert");
    expect(
      screen.getByText(
        "La connexion a peut-être été coupée : la page se rechargera au retour du réseau.",
      ),
    ).toBeInTheDocument();

    // La silhouette répond tout de suite au clic.
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      screen.getByRole("status", { name: "Chargement de la sortie" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { level: 1, name: "Course à pied" }),
    ).toBeInTheDocument();
  });

  it("montre la silhouette de la page pendant le chargement", async () => {
    vi.mocked(apiClient.getActivity).mockReturnValue(new Promise(() => {}));
    renderAt("/activites/sortie-course");

    expect(
      await screen.findByRole("status", { name: "Chargement de la sortie" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("revient à l'accueil ou aux activités du profil selon la provenance", async () => {
    const fromHome = renderAt("/activites/sortie-course?depuis=accueil");
    fireEvent.click(
      await screen.findByRole("button", { name: "Retour à l’accueil" }),
    );
    expect(push).toHaveBeenLastCalledWith("/accueil", "back", "replace");
    fromHome.unmount();

    renderAt("/activites/sortie-course");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retour aux activités du profil",
      }),
    );
    expect(push).toHaveBeenLastCalledWith(
      "/profil?onglet=activites",
      "back",
      "replace",
    );
  });

  it("garde la vitesse au format du vélo", async () => {
    vi.mocked(apiClient.getActivity).mockResolvedValue(ride);
    renderAt("/activites/velo-42");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Vélo" }),
    ).toBeInTheDocument();
    expect(measure("Distance")).toBe("10 km");
    expect(measure("Vitesse moyenne")).toBe("20,0 km/h");
    expect(traceMap()).toBeInTheDocument();
  });

  it("présente une natation de montre sans tracé, sans tableau ni D+", async () => {
    vi.mocked(apiClient.getActivity).mockResolvedValue(swim);
    const { container } = renderAt("/activites/sortie-piscine");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Natation" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Aucun tracé GPS disponible pour cette sortie."),
    ).toBeInTheDocument();
    expect(measure("Distance")).toBe("750 m");
    expect(screen.getByText("Apple Watch")).toBeInTheDocument();
    expect(
      within(statsSection()).queryByText("Dénivelé positif"),
    ).not.toBeInTheDocument();
    expect(
      within(statsSection()).queryByText("Temps en pause"),
    ).not.toBeInTheDocument();
    expect(container.querySelector("table")).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Profil de la sortie" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Confidentialité de la carte" }),
    ).not.toBeInTheDocument();
  });
});

describe("sortie d'un ami", () => {
  it("charge la sortie avec les deux identifiants et présente son auteur", async () => {
    renderAt(FRIEND_PATH);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Course à pied" }),
    ).toBeInTheDocument();
    expect(apiClient.getFriendActivity).toHaveBeenCalledWith(
      FRIEND.id,
      FRIEND_ACTIVITY_ID,
      expect.any(AbortSignal),
    );
    const athlete = screen.getByRole("link", {
      name: `Voir le profil de ${FRIEND.username}, niveau 7`,
    });
    expect(athlete).toHaveAttribute("href", `/amis/${FRIEND.id}`);
    expect(within(athlete).getByText(FRIEND.username)).toBeInTheDocument();
    expect(within(athlete).getByText("Niveau 7")).toBeInTheDocument();

    expect(screen.getByText("Téléphone")).toBeInTheDocument();
    expect(measure("Temps en pause")).toBe("2 min 10 s");
    expect(measure("Altitude maximale")).toBe("54 m");
    expect(
      within(statsSection()).queryByText("Expérience"),
    ).not.toBeInTheDocument();

    expect(apiClient.getActivity).not.toHaveBeenCalled();
    expect(outbox.getLocalActivity).not.toHaveBeenCalled();
    expect(
      screen.queryByLabelText("Options d’export de la sortie"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Confidentialité de la carte" }),
    ).not.toBeInTheDocument();
  });

  it("masque le départ et l'arrivée sans jamais donner le rayon", async () => {
    renderAt(FRIEND_PATH);

    expect(
      await screen.findByText("Départ et arrivée masqués"),
    ).toBeInTheDocument();
    expect(traceMap().querySelector(".sq-activity-trace-start")).toBeNull();
    expect(traceMap().querySelector(".sq-activity-trace-end")).toBeNull();
    expect(traceMap().querySelector(".sq-activity-trace-hidden")).toBeNull();
    expect(document.body.textContent).not.toMatch(/200\s?m/);
    expect(document.querySelector("[aria-label*='200']")).toBeNull();
  });

  it("n'affiche pas le curseur dans une zone masquée", async () => {
    renderAt(FRIEND_PATH);

    const slider = await screen.findByRole("slider", {
      name: "Position sur la sortie",
    });
    fireEvent.keyDown(slider, { key: "Home" });
    expect(traceMap().querySelector(".sq-activity-trace-cursor")).toBeNull();

    for (let step = 0; step < 5; step += 1) {
      fireEvent.keyDown(slider, { key: "PageUp" });
    }
    expect(
      traceMap().querySelector(".sq-activity-trace-cursor"),
    ).not.toBeNull();
  });

  it("signale une sortie introuvable ou qui n'est plus partagée", async () => {
    vi.mocked(apiClient.getFriendActivity).mockRejectedValue(
      new ApiError("Sortie introuvable.", 404),
    );
    renderAt(FRIEND_PATH);

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Sortie introuvable",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Elle a peut-être été supprimée, ou elle n'est pas visible depuis ce compte.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
  });

  it("réessaie après une panne, au clic puis au retour du réseau", async () => {
    vi.mocked(apiClient.getFriendActivity)
      .mockRejectedValueOnce(new TypeError("hors ligne"))
      .mockRejectedValueOnce(new ApiError("Erreur du serveur (503)", 503));
    renderAt(FRIEND_PATH);

    expect(
      await screen.findByText("Impossible de charger cette sortie."),
    ).toHaveAttribute("role", "alert");
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(
      await screen.findByText("Impossible de charger cette sortie."),
    ).toBeInTheDocument();
    expect(apiClient.getFriendActivity).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new Event("online"));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Course à pied" }),
    ).toBeInTheDocument();
    expect(apiClient.getFriendActivity).toHaveBeenCalledTimes(3);
  });

  it("revient aux activités des amis", async () => {
    renderAt(FRIEND_PATH);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Retour aux activités des amis",
      }),
    );
    expect(push).toHaveBeenLastCalledWith(
      "/amis?onglet=activites",
      "back",
      "replace",
    );
  });
});
