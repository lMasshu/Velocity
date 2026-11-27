import React, { useContext, useEffect, useState } from "react";
import { AuthContext } from "../auth/authContext";
import {
  hasPendingDailyQuest,
  hasRejectedDailyQuest,
  recoverQuestProofs,
  getQuestProgress,
  saveQuestProgress,
  clearQuestProgress,
  WORKOUT_OUTBOX_CHANGED,
} from "../services/workoutOutbox";
import { IonAlert, IonContent, IonIcon, IonPage } from "@ionic/react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  checkmarkCircleOutline,
  locationOutline,
  navigateOutline,
  repeatOutline,
  skullOutline,
} from "ionicons/icons";
import TopBar from "../components/TopBar";
import { useGeolocationTracker } from "../hooks/useGeolocationTracker";
import { haversineMeters } from "../services/geo";
import { apiClient, type DailyQuestAttempt } from "../services/apiClient";
import {
  generateRandomQuest,
  type GeneratedQuest,
} from "../services/questGenerator";
import {
  findDailyQuestRoute,
  questDistanceToleranceKm,
} from "../services/dailyQuestRoutes";
import {
  getQuestCheckpoints,
  getQuestTimeLimitSeconds,
} from "../services/questProgress";
import "./Defis.css";

type BossScope = "local" | "national" | "mondial";

const questOptions = [
  {
    type: "loop",
    title: "Boucle",
    difficulty: "Accessible",
    icon: repeatOutline,
    description: "Passe par les étapes et reviens au départ.",
    distances: [1.5, 1.5, 3],
  },
  {
    type: "poi",
    title: "Découverte",
    difficulty: "Intermédiaire",
    icon: locationOutline,
    description: "Rejoins un lieu d’intérêt proche.",
    distances: [1.5, 3, 5],
  },
  {
    type: "distance",
    title: "Défi de distance",
    difficulty: "Soutenu",
    icon: navigateOutline,
    description: "Atteins la distance en suivant ton propre chemin.",
    distances: [3, 5, 8],
  },
] as const;

const Defis: React.FC<{ playerLevel?: number }> = ({ playerLevel = 1 }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [scope, setScope] = useState<BossScope>("local");
  const [attempt, setAttempt] = useState<DailyQuestAttempt | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [quotaError, setQuotaError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [pendingProof, setPendingProof] = useState(false);
  const [rejectedProof, setRejectedProof] = useState(false);
  const playerId = useContext(AuthContext)?.player?.id;
  const [discoveryOrigin, setDiscoveryOrigin] = useState<
    [number, number] | null
  >(null);
  const [discovery, setDiscovery] = useState<GeneratedQuest | null>();
  const [loop, setLoop] = useState<GeneratedQuest | null>();
  const [routeRefresh, setRouteRefresh] = useState(0);
  const tier = playerLevel >= 10 ? 2 : playerLevel >= 5 ? 1 : 0;
  const { position, status: gpsStatus } = useGeolocationTracker(
    location.pathname === "/defis" &&
      !checking &&
      !quotaError &&
      attempt?.status !== "active" &&
      attempt?.status !== "completed",
  );
  const departureMeters =
    loop && position ? haversineMeters(position.coords, loop.origin) : 0;
  const [resume, setResume] =
    useState<Awaited<ReturnType<typeof getQuestProgress>>>(null);

  useEffect(() => {
    setResume(null);
    if (
      !playerId ||
      checking ||
      pendingProof ||
      (!quotaError && attempt?.status !== "active")
    )
      return;
    let current = true;
    void getQuestProgress(playerId, quotaError ? undefined : attempt?.id).then(
      (entry) => {
        if (current) setResume(entry);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [playerId, checking, pendingProof, quotaError, attempt, location.key]);

  useEffect(() => {
    if (!playerId) return;
    let current = true;
    const load = (): void => {
      void hasRejectedDailyQuest(
        playerId,
        new Date().toISOString().slice(0, 10),
      ).then(
        (rejected) => {
          if (current) setRejectedProof(rejected);
        },
        () => undefined,
      );
      void hasPendingDailyQuest(
        playerId,
        new Date().toISOString().slice(0, 10),
      ).then(
        (pending) => {
          if (current) setPendingProof(pending);
        },
        () => undefined,
      );
    };
    const onChange = (): void => {
      load();
    };
    load();
    window.addEventListener(WORKOUT_OUTBOX_CHANGED, onChange);
    return () => {
      current = false;
      window.removeEventListener(WORKOUT_OUTBOX_CHANGED, onChange);
    };
  }, [location.key, playerId]);

  useEffect(() => {
    if (location.pathname !== "/defis") {
      setDiscoveryOrigin(null);
      setDiscovery(undefined);
      setLoop(undefined);
    } else if (
      !discoveryOrigin &&
      position &&
      position.accuracy !== null &&
      position.accuracy <= 50
    ) {
      setDiscoveryOrigin(position.coords);
    }
  }, [discoveryOrigin, location.pathname, position]);

  useEffect(() => {
    if (!discoveryOrigin || location.pathname !== "/defis") return;
    let current = true;
    setDiscovery(undefined);
    setLoop(undefined);
    const token = import.meta.env.VITE_MAPBOX_TOKEN;
    void findDailyQuestRoute(
      "poi",
      discoveryOrigin,
      questOptions[1].distances[tier],
      token,
    ).then(
      (quest) => {
        if (current) setDiscovery(quest);
      },
      () => {
        if (current) setDiscovery(null);
      },
    );
    void findDailyQuestRoute(
      "loop",
      discoveryOrigin,
      questOptions[0].distances[tier],
      token,
    ).then(
      (quest) => {
        if (current) setLoop(quest);
      },
      () => {
        if (current) setLoop(null);
      },
    );
    return () => {
      current = false;
    };
  }, [discoveryOrigin, location.pathname, tier, routeRefresh]);

  useEffect(() => {
    if (location.pathname !== "/defis") return;
    let active = true;
    setChecking(true);
    setQuotaError(false);
    void (async () => {
      if (playerId) {
        try {
          // L'échéance peut tomber pendant la consultation du serveur.
          await recoverQuestProofs(playerId, true);
          const pending = await hasPendingDailyQuest(
            playerId,
            new Date().toISOString().slice(0, 10),
          );
          if (active) setPendingProof(pending);
        } catch {
          // La consultation du quota reste possible si le stockage est indisponible.
        }
      }
      return active ? apiClient.getDailyQuest() : null;
    })()
      .then(
        (quest) => {
          if (active) setAttempt(quest);
        },
        () => {
          if (!active) return;
          setQuotaError(true);
          setAttempt((current) =>
            current?.status === "active" && current.expiresAt <= Date.now()
              ? null
              : current,
          );
        },
      )
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [location.key, location.pathname, pendingProof, playerId, refresh]);

  useEffect(() => {
    if (location.pathname !== "/defis") return;
    const refreshQuota = (): void => setRefresh((value) => value + 1);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "visible") refreshQuota();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const remaining =
      attempt?.status === "active" ? attempt.expiresAt - Date.now() : null;
    // Une réponse active partie juste avant l'échéance peut arriver après celle-ci.
    const timer =
      remaining === null
        ? undefined
        : window.setTimeout(refreshQuota, remaining > 0 ? remaining : 1000);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearTimeout(timer);
    };
  }, [attempt, location.pathname]);

  const launch = async (
    option: (typeof questOptions)[number],
  ): Promise<void> => {
    if (busy) return;
    setError(null);
    const limit = option.type === "distance" ? 25 : 50;
    if (
      gpsStatus === "denied" ||
      !position ||
      position.accuracy === null ||
      position.accuracy > limit ||
      Date.now() - position.timestamp > 15_000
    ) {
      setError(
        gpsStatus === "denied"
          ? "Autorise la localisation précise dans les réglages pour démarrer."
          : "Attends un signal GPS précis pour démarrer. Le chrono n’a pas commencé.",
      );
      return;
    }
    if (option.type === "loop" && departureMeters > 100) {
      setError("Rejoins le départ ou recalcule le circuit depuis ta position.");
      return;
    }
    setBusy(true);
    try {
      const quest =
        option.type === "loop"
          ? loop
          : option.type === "poi"
            ? discovery
            : await generateRandomQuest({
                userLocation: position?.coords ?? [0, 0],
                preferredType: "distance",
                targetDistanceKm: option.distances[tier],
              });
      if (!quest) return;
      await startDailyQuest(quest);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Quête indisponible. Réessaie.",
      );
      setRefresh((value) => value + 1);
    } finally {
      setBusy(false);
    }
  };

  const abandon = async (): Promise<void> => {
    if (attempt?.status !== "active" || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.finishDailyQuest(attempt.id);
      if (playerId)
        void clearQuestProgress(playerId, attempt.id).catch(() => undefined);
      setRefresh((value) => value + 1);
    } catch {
      setError("Impossible d’abandonner la tentative. Réessaie.");
    } finally {
      setBusy(false);
    }
  };

  const startDailyQuest = async (quest: GeneratedQuest): Promise<void> => {
    if (quest.type === "linear") return;
    const goal =
      quest.type === "distance"
        ? { type: quest.type, meters: quest.targetDistanceMeters! }
        : { type: quest.type, checkpoints: getQuestCheckpoints(quest) };
    const attempt = await apiClient.startDailyQuest(
      goal,
      getQuestTimeLimitSeconds(quest),
    );
    const dailyQuest = { ...quest, id: attempt.id, attempt };
    if (playerId)
      await saveQuestProgress(playerId, dailyQuest, []).catch(() => undefined);
    navigate("/enregistrer", {
      state: { dailyQuest },
    });
  };

  return (
    <IonPage>
      <TopBar title="Défis" />

      <IonContent fullscreen className="sq-defis-content">
        <main className="sq-defis-container">
          <header className="sq-defis-header">
            <h1 className="sq-defis-title">Défis</h1>
            <p className="sq-defis-subtitle">
              Choisis un objectif et relève-le pendant ta sortie.
            </p>
          </header>

          <section
            className="sq-defis-quests-section"
            aria-labelledby="daily-quest-heading"
          >
            <h2
              id="daily-quest-heading"
              className="sq-defis-section-title sq-defis-quest-heading"
            >
              Quêtes du jour
              {!checking && !quotaError && attempt?.status !== "completed" && (
                <span
                  className="sq-defis-quest-dot"
                  role="img"
                  aria-label="Quête du jour à réaliser"
                />
              )}
            </h2>
            <p className="sq-defis-quest-metrics">
              Choisis une quête. La carte te guide, et seule une réussite compte
              pour aujourd’hui.
            </p>
            {checking && (
              <p className="sq-defis-quest-status" role="status">
                Chargement des quêtes…
              </p>
            )}
            {quotaError && (
              <div className="sq-defis-quest-status" role="alert">
                Impossible de vérifier l’état de tes quêtes.{" "}
                <button
                  className="sq-defis-quest-retry"
                  type="button"
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  Réessayer
                </button>
              </div>
            )}
            {!checking && !quotaError && attempt?.status === "completed" && (
              <p className="sq-defis-quest-status" role="status">
                <IonIcon icon={checkmarkCircleOutline} aria-hidden="true" />
                Tu as réussi ta quête du jour.
              </p>
            )}
            {pendingProof && (
              <p className="sq-defis-quest-status" role="status">
                Objectif atteint · en attente de synchronisation.
              </p>
            )}
            {rejectedProof &&
              !pendingProof &&
              attempt?.status !== "completed" && (
                <p
                  className="sq-defis-quest-status sq-defis-quest-error"
                  role="alert"
                >
                  Ta dernière tentative n’a pas pu être confirmée.
                </p>
              )}
            {!pendingProof &&
              (resume ||
                (!checking && !quotaError && attempt?.status === "active")) && (
                <div className="sq-defis-quest-status sq-defis-current-quest">
                  <strong>{resume?.quest.title ?? "Quête en cours"}</strong>
                  <span>
                    {resume
                      ? "Ton chrono continue pendant la pause du suivi."
                      : "Le suivi est disponible sur l’appareil où tu as démarré."}
                  </span>
                  {resume && (
                    <button
                      type="button"
                      className="sq-button-primary"
                      onClick={() =>
                        navigate("/enregistrer", {
                          state: {
                            dailyQuest: resume.quest,
                            fixes: resume.fixes,
                          },
                        })
                      }
                    >
                      Reprendre la quête
                    </button>
                  )}
                  {!quotaError && attempt?.status === "active" && (
                    <button
                      type="button"
                      className="sq-defis-abandon"
                      disabled={busy}
                      onClick={() => setConfirmAbandon(true)}
                    >
                      Abandonner la tentative
                    </button>
                  )}
                </div>
              )}
            {error && (
              <p
                className="sq-defis-quest-status sq-defis-quest-error"
                role="alert"
              >
                {error}
              </p>
            )}
            {busy && (
              <p className="sq-defis-quest-status" role="status">
                {attempt?.status === "active"
                  ? "Abandon en cours…"
                  : "Démarrage de la quête…"}
              </p>
            )}
            {!pendingProof &&
              !resume &&
              attempt?.status !== "active" &&
              attempt?.status !== "completed" && (
                <div className="sq-defis-quests-list">
                  {questOptions
                    .filter(
                      (option) => option.type !== "poi" || discovery !== null,
                    )
                    .map((option) => {
                      const route = option.type === "loop" ? loop : discovery;
                      const targetKm = option.distances[tier];
                      const requiresRoute = option.type !== "distance";
                      const ready = !requiresRoute || Boolean(route);
                      const farFromDeparture =
                        option.type === "loop" && departureMeters > 100;
                      return (
                        <article
                          key={option.type}
                          className="sq-card sq-defis-daily-card"
                        >
                          <div
                            className="sq-defis-daily-art"
                            aria-hidden="true"
                          >
                            <svg viewBox="0 0 64 64" fill="none">
                              <path
                                d="M-4 51C12 51 9 35 22 35S29 55 43 55 48 42 68 42M-4 59C10 59 14 46 22 46S29 64 43 64 55 49 68 49M-5 26C11 26 8 9 22 9S34 19 46 19 55 5 68 5M-3 32C13 32 15 17 22 17S35 27 46 27 56 14 67 14"
                                stroke="currentColor"
                                strokeWidth="1"
                              />
                            </svg>
                            <IonIcon
                              icon={option.icon}
                              className="sq-defis-daily-icon"
                            />
                          </div>
                          <div className="sq-defis-quest-info">
                            <h3 className="sq-defis-quest-name">
                              {option.title}
                            </h3>
                            <p className="sq-defis-quest-metrics">
                              {option.type === "poi" && route?.targetPoiName
                                ? `Rejoins ${route.targetPoiName}.`
                                : option.description}
                            </p>
                            <p className="sq-defis-quest-meta">
                              {option.difficulty}
                              {requiresRoute &&
                                route &&
                                ` · ${route.route.distanceKm.toLocaleString("fr-FR")} km${option.type === "poi" ? " aller" : ""} · ${route.route.durationMinutes} min estimées`}
                              {!requiresRoute &&
                                ` · ${targetKm.toLocaleString("fr-FR")} km à parcourir`}
                            </p>
                            {!ready && (
                              <p className="sq-defis-quest-metrics">
                                {route === null
                                  ? "Aucun circuit praticable trouvé."
                                  : discoveryOrigin
                                    ? "Recherche d’un tracé…"
                                    : gpsStatus === "denied"
                                      ? "Autorise la localisation précise dans les réglages."
                                      : "En attente d’une position GPS précise."}
                              </p>
                            )}
                            {option.type === "loop" &&
                              route &&
                              Math.abs(route.route.distanceKm - targetKm) >
                                questDistanceToleranceKm(targetKm) && (
                                <p className="sq-defis-quest-metrics">
                                  Circuit le plus proche de la cible de{" "}
                                  {targetKm.toLocaleString("fr-FR")} km.
                                </p>
                              )}
                            {farFromDeparture && (
                              <p className="sq-defis-quest-metrics">
                                Départ à {Math.round(departureMeters)} m.
                              </p>
                            )}
                          </div>
                          <button
                            className="sq-button-primary"
                            type="button"
                            disabled={
                              busy ||
                              checking ||
                              quotaError ||
                              pendingProof ||
                              (!ready && route !== null) ||
                              attempt?.status === "active" ||
                              attempt?.status === "completed"
                            }
                            aria-label={
                              (route === null && requiresRoute) ||
                              farFromDeparture
                                ? undefined
                                : `Lancer la quête : ${option.title}`
                            }
                            onClick={() => {
                              if (farFromDeparture && position)
                                setDiscoveryOrigin(position.coords);
                              else if (!ready)
                                setRouteRefresh((value) => value + 1);
                              else void launch(option);
                            }}
                          >
                            {farFromDeparture
                              ? "Recalculer depuis ma position"
                              : !ready && route === null
                                ? "Réessayer"
                                : "Lancer la quête"}
                          </button>
                        </article>
                      );
                    })}
                </div>
              )}
          </section>
          <section
            className="sq-defis-raids-section"
            aria-labelledby="raid-heading"
          >
            <h2 id="raid-heading" className="sq-defis-section-title">
              Boss de raid
            </h2>
            <p className="sq-defis-quest-metrics">
              Un défi collectif, séparé de ta quête du jour.
            </p>
            <details className="sq-card sq-defis-raid-preview">
              <summary>
                <IonIcon icon={skullOutline} aria-hidden="true" /> Voir l’aperçu
                du raid
              </summary>
              <div className="sq-defis-boss-card">
                <p className="sq-defis-boss-meta">
                  Données de démonstration · Raid {scope}
                </p>
                <h3 className="sq-defis-boss-name">Titan de la ville</h3>
                <div className="sq-defis-hp-wrap">
                  <div
                    className="sq-defis-hp-bar"
                    role="progressbar"
                    aria-label="Points de vie du boss"
                    aria-valuenow={58}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="sq-defis-hp-fill"
                      style={{ width: "58%" }}
                    />
                  </div>
                  <div className="sq-defis-hp-labels">
                    <span className="sq-tabular">580 000 / 1 000 000 PV</span>
                    <span className="sq-tabular sq-defis-hp-percent">58 %</span>
                  </div>
                </div>
                <p className="sq-defis-contribution">
                  Exemple de contribution : <strong>860 points</strong>
                </p>
                <div
                  className="sq-defis-scope-tabs"
                  role="group"
                  aria-label="Portée du raid"
                >
                  {(["local", "national", "mondial"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={`sq-defis-scope-tab ${scope === value ? "is-active" : ""}`}
                      aria-pressed={scope === value}
                      onClick={() => setScope(value)}
                    >
                      {value[0].toUpperCase() + value.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            </details>
          </section>
        </main>
        <IonAlert
          isOpen={confirmAbandon}
          header="Abandonner la tentative ?"
          message="Ta progression sera perdue, mais tu pourras lancer une autre quête aujourd’hui."
          buttons={[
            { text: "Annuler", role: "cancel" },
            {
              text: "Abandonner",
              role: "destructive",
              handler: () => {
                void abandon();
              },
            },
          ]}
          onDidDismiss={() => setConfirmAbandon(false)}
        />
      </IonContent>
    </IonPage>
  );
};

export default Defis;
