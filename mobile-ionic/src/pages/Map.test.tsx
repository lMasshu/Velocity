import {
  act,
  fireEvent,
  render as renderWithoutToasts,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import MapPage from "./Map";
import Defis from "./Defis";
import ToastHost from "../components/ToastHost";
const render = (ui: ReactNode) =>
  renderWithoutToasts(<ToastHost>{ui}</ToastHost>);
import { apiClient } from "../services/apiClient";
import type { ActivitySaveResult } from "../services/apiClient";
import * as geolocation from "../hooks/useGeolocationTracker";
import type { TrackedPosition } from "../hooks/useGeolocationTracker";
import * as dailyQuestRoutes from "../services/dailyQuestRoutes";
import { isWorkoutInProgress } from "../hooks/useWorkoutInProgress";

vi.mock("../hooks/useGeolocationTracker", () => ({
  useGeolocationTracker: vi.fn(() => ({
    position: null,
    status: "waiting",
    error: null,
  })),
}));
const mapCalls = vi.hoisted(() => ({ fitBounds: [] as unknown[][] }));
vi.mock("mapbox-gl", () => ({
  default: {
    Map: class {
      on() {}
      remove() {}
      resize() {}
      setStyle() {}
      flyTo() {}
      easeTo() {}
      fitBounds(...args: unknown[]) {
        mapCalls.fitBounds.push(args);
      }
      isStyleLoaded() {
        return false;
      }
      once() {}
    },
    LngLatBounds: class {
      extend() {
        return this;
      }
    },
    Marker: class {
      setLngLat() {
        return this;
      }
      addTo() {
        return this;
      }
      remove() {}
    },
  },
}));
vi.mock("@ionic/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ionic/react")>();
  return {
    ...actual,
    IonPage: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    IonContent: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    IonModal: ({
      children,
      isOpen,
    }: {
      children: ReactNode;
      isOpen: boolean;
    }) => (isOpen ? <div role="dialog">{children}</div> : null),
    useIonViewDidEnter: () => {},
    IonAlert: ({
      isOpen,
      buttons,
      onDidDismiss,
    }: {
      isOpen: boolean;
      buttons: { text: string; handler?: () => void }[];
      onDidDismiss: () => void;
    }) =>
      isOpen ? (
        <div>
          {buttons.map((button) => (
            <button
              key={button.text}
              onClick={() => {
                button.handler?.();
                onDidDismiss();
              }}
            >
              {button.text}
            </button>
          ))}
        </div>
      ) : null,
    IonToast: ({ isOpen, message }: { isOpen: boolean; message: string }) =>
      isOpen ? <div role="status">{message}</div> : null,
  };
});

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(100000);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.mocked(geolocation.useGeolocationTracker).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("choisit une quête dans Défis et ouvre seulement son suivi dans Enregistrer", async () => {
  vi.spyOn(geolocation, "useGeolocationTracker").mockReturnValue({
    position: {
      coords: [2, 49],
      latitude: 49,
      longitude: 2,
      altitude: null,
      speed: null,
      accuracy: 5,
      timestamp: 100000,
    },
    status: "tracking",
    error: null,
    resetSpeedHistory: vi.fn(),
    retry: vi.fn(),
  });
  vi.spyOn(dailyQuestRoutes, "findDailyQuestRoute").mockImplementation(
    (type) =>
      type === "poi" ? new Promise(() => undefined) : Promise.resolve(null),
  );
  vi.spyOn(apiClient, "getDailyQuest").mockResolvedValue(null);
  vi.spyOn(apiClient, "getDailyQuestOffers").mockResolvedValue([
    {
      type: "distance",
      difficulty: "medium",
      label: "Intermédiaire",
      targetMeters: 3000,
      rewardXp: 200,
    },
  ]);
  const start = vi.spyOn(apiClient, "startDailyQuest").mockResolvedValue({
    id: "daily-id",
    day: "2026-11-26",
    startedAt: 100000,
    expiresAt: 3_340_000,
    status: "active",
  });
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={["/defis"]}
    >
      <Routes>
        <Route path="/defis" element={<Defis />} />
        <Route path="/enregistrer" element={<MapPage />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(
    await screen.findByRole("heading", { name: "Boucle" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Découverte" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      screen.getByRole("button", {
        name: "Lancer la quête : Défi de distance",
      }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Lancer la quête : Défi de distance" }),
  );
  await waitFor(() =>
    expect(start).toHaveBeenCalledWith(
      { type: "distance", meters: 3000 },
      3240,
      "run",
      [2, 49],
    ),
  );
  expect(await screen.findByText("Distance restante")).toBeInTheDocument();
  expect(
    screen.queryByRole("radiogroup", { name: "Sport" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Quêtes du jour")).not.toBeInTheDocument();
});

it("does not reset workout B when workout A's pending save completes", async () => {
  let resolveSave!: (result: ActivitySaveResult) => void;
  vi.spyOn(apiClient, "saveActivity").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSave = resolve;
      }),
  );
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  vi.mocked(Date.now).mockReturnValue(101000);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Enregistrer l'activité" }),
  );
  // La sortie A est en cours d'envoi : on la supprime de l'écran (avec confirmation) pour en démarrer une autre.
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  fireEvent.click(screen.getByRole("button", { name: "Supprimer la sortie" }));
  fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
  vi.mocked(Date.now).mockReturnValue(103000);
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  await act(async () =>
    resolveSave({
      activityId: "workout-a",
      xpEarned: 0,
      newLevel: 1,
      previousLevel: 1,
      levelUp: false,
      totalExperience: 0,
      distanceMeters: 0,
      durationSeconds: 1,
    }),
  );
  expect(
    screen.queryByRole("button", { name: "Démarrer" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
});

it("should render segment controls for Statistiques and Carte GPS", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  expect(screen.getByText("Statistiques")).toBeInTheDocument();
  expect(screen.getByText("Carte GPS")).toBeInTheDocument();
});

it("should switch to Statistiques screen and show workout metrics", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Statistiques"));
  expect(screen.getByText("Course à pied")).toBeInTheDocument();
  expect(screen.getByText("Rythme réel")).toBeInTheDocument();
  expect(screen.getByText("Distance")).toBeInTheDocument();
  // XP affichée comme une estimation : le serveur fixe la valeur définitive.
  expect(screen.getByText("XP estimée")).toBeInTheDocument();
  expect(screen.getByText("Démarrer la course")).toBeInTheDocument();
});

it("affiche la distance parcourue avec une virgule décimale et l'XP estimée en XP", () => {
  let emitPosition: ((position: TrackedPosition) => void) | undefined;
  vi.mocked(geolocation.useGeolocationTracker).mockImplementation(
    (_enabled, onPosition) => {
      emitPosition = onPosition;
      return {
        position: null,
        status: "tracking",
        error: null,
        resetSpeedHistory: vi.fn(),
        retry: vi.fn(),
      };
    },
  );
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Statistiques"));
  fireEvent.click(screen.getByText("Démarrer la course"));

  // Trois positions précises, toutes les 4 s, à 40 m l'une de l'autre : 80 m parcourus.
  [49, 49.00036, 49.00072].forEach((latitude, index) => {
    const timestamp = 101_000 + index * 4000;
    vi.mocked(Date.now).mockReturnValue(timestamp);
    act(() =>
      emitPosition?.({
        coords: [2, latitude],
        latitude,
        longitude: 2,
        altitude: null,
        speed: null,
        accuracy: 5,
        timestamp,
      }),
    );
  });

  expect(screen.getByText("0,08")).toBeInTheDocument();
  const xpCard = screen
    .getByText("XP estimée")
    .closest(".sq-workout-stat-card");
  expect(xpCard?.querySelector(".sq-workout-stat-val")).toHaveTextContent(
    /^\+\d+ XP$/,
  );
});

it("should toggle to recording when clicking Démarrer", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByText("Statistiques"));
  fireEvent.click(screen.getByText("Démarrer la course"));
  expect(screen.getByText("En cours")).toBeInTheDocument();
  expect(screen.getByText("Pause")).toBeInTheDocument();
  expect(screen.getByText("Terminer")).toBeInTheDocument();
});

it("should show HUD live on Carte GPS mode", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  expect(screen.getByLabelText("Données d'enregistrement")).toBeInTheDocument();
  expect(screen.getByText("Démarrer")).toBeInTheDocument();
});

it("should not render obsolete test pins A and B", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  expect(screen.queryByText("Point A (Départ)")).not.toBeInTheDocument();
  expect(screen.queryByText("Point B (Objectif)")).not.toBeInTheDocument();
  expect(screen.queryByText("Départ (A)")).not.toBeInTheDocument();
});

it("should render follow-me locate button", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  expect(screen.getByTitle(/Suivi GPS actif|Recentrer/)).toBeInTheDocument();
});

it("should automatically start workout when arriving with autoStart state from Home", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[
        { pathname: "/enregistrer", state: { autoStart: true } },
      ]}
    >
      <MapPage />
    </MemoryRouter>,
  );
  expect(screen.getByText("Pause")).toBeInTheDocument();
  expect(screen.getByText("Terminer")).toBeInTheDocument();
});

it("lancée depuis un parcours : vue Carte, tracé cadré et parcours masquable", async () => {
  localStorage.clear();
  mapCalls.fitBounds.length = 0;
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[
        {
          pathname: "/enregistrer",
          state: {
            autoStart: true,
            sport: "trail",
            view: "map",
            guideRoute: {
              id: "r1",
              title: "Boucle de 12 km",
              coordinates: [
                [4.83, 45.75],
                [4.85, 45.77],
                [4.83, 45.75],
              ],
            },
          },
        },
      ]}
    >
      <MapPage />
    </MemoryRouter>,
  );

  const banner = await screen.findByText(/Parcours suivi/);
  expect(banner.closest('[role="status"]')).toHaveTextContent(
    "Boucle de 12 km",
  );
  expect(screen.getByText("Carte GPS")).toHaveClass("is-active");
  expect(screen.getByText("Pause")).toBeInTheDocument();
  expect(isWorkoutInProgress()).toBe(true);
  expect(mapCalls.fitBounds).toHaveLength(1);

  fireEvent.click(screen.getByRole("button", { name: "Masquer le parcours" }));
  expect(screen.queryByText(/Parcours suivi/)).not.toBeInTheDocument();
  // La sortie continue sans le tracé.
  expect(screen.getByText("Pause")).toBeInTheDocument();
});

it("lancée depuis le choix du sport : vue Statistiques, sport choisi et chrono démarré", async () => {
  localStorage.clear();
  const save = vi.spyOn(apiClient, "saveActivity").mockResolvedValue(SAVE_OK);
  function LaunchRequest() {
    const location = useLocation();
    return <p data-testid="demande">{JSON.stringify(location.state)}</p>;
  }
  const { unmount } = render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={[
        {
          pathname: "/enregistrer",
          state: { autoStart: true, sport: "bike", view: "stats" },
        },
      ]}
    >
      <MapPage />
      <LaunchRequest />
    </MemoryRouter>,
  );

  // Écran Statistiques, avec le sport choisi et la sortie en cours.
  expect(screen.getByText("Vélo")).toBeInTheDocument();
  expect(screen.getByText("Vitesse")).toBeInTheDocument();
  expect(screen.getByText("En cours")).toBeInTheDocument();
  expect(isWorkoutInProgress()).toBe(true);
  // La demande est consommée : un retour arrière ne relance pas de sortie.
  await waitFor(() =>
    expect(screen.getByTestId("demande")).toHaveTextContent("null"),
  );

  vi.mocked(Date.now).mockReturnValue(104000);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer l'activité" }),
    ),
  );
  expect(save.mock.calls[0][0].activityType).toBe("bike");
  unmount();
  expect(isWorkoutInProgress()).toBe(false);
  localStorage.clear();
});

it("keeps the finished course after a failed save and retries its original snapshot", async () => {
  const save = vi
    .spyOn(apiClient, "saveActivity")
    .mockRejectedValueOnce(new Error("offline"));
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  vi.mocked(Date.now).mockReturnValue(105250);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  vi.mocked(Date.now).mockReturnValue(135250);
  fireEvent.click(
    screen.getByRole("button", { name: "Enregistrer l'activité" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sortie conservée en mémoire",
    ),
  );
  expect(
    screen.queryByRole("button", { name: "Démarrer" }),
  ).not.toBeInTheDocument();
  save.mockResolvedValueOnce({
    activityId: "id",
    xpEarned: 0,
    newLevel: 1,
    previousLevel: 1,
    levelUp: false,
    totalExperience: 0,
    distanceMeters: 0,
    durationSeconds: 5.25,
  });
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer l'activité" }),
    ),
  );
  expect(screen.getByRole("button", { name: "Démarrer" })).toBeInTheDocument();
  expect(save.mock.calls[0][0]).toEqual(save.mock.calls[1][0]);
  expect(save.mock.calls[1][0].endedAt).toBe("1970-01-01T00:01:45.250Z");
});

const SAVE_OK: ActivitySaveResult = {
  activityId: "id",
  xpEarned: 0,
  newLevel: 1,
  previousLevel: 1,
  levelUp: false,
  totalExperience: 0,
  distanceMeters: 0,
  durationSeconds: 1,
};

it("« Annuler » dans la fenêtre de fin reprend la course au lieu de l'effacer", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  vi.mocked(Date.now).mockReturnValue(101000);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  // « Terminer » met la course en pause le temps de choisir.
  expect(screen.getByRole("button", { name: "Reprendre" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

  expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Démarrer" })).toBeNull();
});

it("supprimer une sortie demande une confirmation ; « Garder » ne perd rien", () => {
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));

  fireEvent.click(screen.getByRole("button", { name: "Supprimer la sortie" }));
  fireEvent.click(screen.getByRole("button", { name: "Garder" }));
  expect(
    screen.getByRole("button", { name: "Enregistrer l'activité" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Démarrer" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Supprimer la sortie" }));
  fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
  expect(screen.getByRole("button", { name: "Démarrer" })).toBeInTheDocument();
});

it("enregistre le sport choisi avant le départ et affiche la vitesse à vélo", async () => {
  localStorage.clear();
  const save = vi.spyOn(apiClient, "saveActivity").mockResolvedValue(SAVE_OK);
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <MapPage />
    </MemoryRouter>,
  );
  const [velo] = screen.getAllByRole("radio", { name: "Vélo" });
  fireEvent.click(velo);
  expect(screen.getAllByLabelText("Vitesse (km/h)").length).toBeGreaterThan(0);
  expect(localStorage.getItem("stride_last_sport")).toBe("bike");

  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  // Pendant la course, le sport ne se change plus.
  expect(screen.queryByRole("radio", { name: "Vélo" })).toBeNull();
  vi.mocked(Date.now).mockReturnValue(104000);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer l'activité" }),
    ),
  );

  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0][0].activityType).toBe("bike");
  localStorage.clear();
});

it("après l'enregistrement, ouvre l'historique du profil", async () => {
  vi.spyOn(apiClient, "saveActivity").mockResolvedValue(SAVE_OK);
  function ProfileStub() {
    const location = useLocation();
    return (
      <p>
        profil, onglet{" "}
        {(location.state as { profileTab?: string } | null)?.profileTab}
      </p>
    );
  }
  render(
    <MemoryRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      initialEntries={["/enregistrer"]}
    >
      <Routes>
        <Route path="/enregistrer" element={<MapPage />} />
        <Route path="/profil" element={<ProfileStub />} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Démarrer" }));
  vi.mocked(Date.now).mockReturnValue(102000);
  fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Enregistrer l'activité" }),
    ),
  );

  expect(
    await screen.findByText("profil, onglet activities"),
  ).toBeInTheDocument();
});
