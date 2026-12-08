import React, { useContext, useEffect, useRef, useState } from "react";
import ActivityTrace from "../components/ActivityTrace";
import QuestTracePreview from "../components/QuestTracePreview";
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
import { IonAlert, IonContent, IonIcon } from "@ionic/react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  checkmarkCircleOutline,
  locationOutline,
  navigateOutline,
  repeatOutline,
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

import RaidBossBanner from "../components/RaidBossBanner";
import CollectiveChallengeHistory from "../components/CollectiveChallengeHistory";
import CollectiveChallengeCredits from "../components/CollectiveChallengeCredits";
import AbbreviatedText from "../components/AbbreviatedText";
import { useRaidFeed } from "../hooks/useRaidFeed";
import type { DailyQuestOffer } from "../services/apiClient";
import { useWatchLink } from "../hooks/useWatchLink";
import { importWatchWorkouts } from "../services/watchSync";
import { RECORDABLE_SPORTS, isRecordableSport } from "../services/workoutSport";
import type { SportType } from "../services/activityStats";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { formatProgressPoints } from "../services/progressPoints";
import { formatChallengePoints } from "../services/collectiveChallenge";

const questOptions = [
  {
    type: "loop",
    title: "Boucle",
    icon: repeatOutline,
    description: "Passe par les étapes et reviens au départ.",
  },
  {
    type: "poi",
    title: "Découverte",
    icon: locationOutline,
    description: "Rejoins un lieu d’intérêt proche.",
  },
  {
    type: "distance",
    title: "Distance libre",
    icon: navigateOutline,
    description: "Atteins la distance en suivant ton propre chemin.",
  },
] as const;

function QuestDifficultyBadge({
  difficulty,
  label,
}: {
  difficulty: NonNullable<DailyQuestOffer["difficulty"]>;
  label?: string;
}) {
  const stars = { easy: "★☆☆", medium: "★★☆", hard: "★★★" }[difficulty];
  return (
    <span
      className={`sq-quest-badge sq-quest-badge--${difficulty}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <span aria-hidden="true">{stars}</span>
    </span>
  );
}

function formatRaidCountdown(expiresAt: string): string {
  const minutes = Math.max(
    0,
    Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000),
  );
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days} j ${hours} h`;
  if (hours) return `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
}

const Defis: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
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
  const [selectedSport, setSelectedSport] = useState<SportType>("run");
  const watchLinked = useWatchLink().status?.state === "linked";
  const sport =
    selectedSport === "swim" && !watchLinked ? "run" : selectedSport;
  // Itinéraires cyclables pour le vélo et le VTT.
  const profile = sport === "bike" || sport === "mtb" ? "bicycle" : undefined;
  // Ionic garde les pages montées : le flux de raids s'arrête en quittant l'onglet.
  const pageActive = location.pathname === "/defis";
  const [dailyOffers, setDailyOffers] = useState<{
    playerId?: string;
    sport: SportType;
    items: DailyQuestOffer[];
  }>();
  const [offersFailed, setOffersFailed] = useState(false);
  const offers =
    dailyOffers?.sport === sport && dailyOffers.playerId === playerId
      ? dailyOffers.items
      : undefined;
  const swimOffer = offers?.find((offer) => offer.type === "swim");
  useEffect(() => {
    if (!pageActive) return;
    let active = true;
    setOffersFailed(false);
    void apiClient.getDailyQuestOffers(sport).then(
      (items) => {
        if (!active) return;
        setDailyOffers((previous) => {
          if (
            previous?.sport === sport &&
            previous.playerId === playerId &&
            previous.items.length === items.length &&
            previous.items.every((offer, index) => {
              const next = items[index];
              return (
                offer.type === next.type &&
                offer.targetMeters === next.targetMeters &&
                offer.difficulty === next.difficulty &&
                offer.label === next.label &&
                offer.rewardXp === next.rewardXp
              );
            })
          ) {
            return previous;
          }
          return { playerId, sport, items };
        });
      },
      () => {
        if (active) {
          setDailyOffers(undefined);
          setOffersFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [pageActive, playerId, sport, refresh]);
  const [regionCode, setRegionCode] = useState("");
  const [detectedRegion, setDetectedRegion] = useState(false);
  const [regionNotDetected, setRegionNotDetected] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [historyLocationKey, setHistoryLocationKey] = useState<string | null>(
    null,
  );
  const scrolledRaidLink = useRef<string | null>(null);
  const {
    feed: raids,
    failed: raidFeedFailed,
    retry: retryRaidFeed,
  } = useRaidFeed(playerId, true, pageActive);
  const raidRegionLookupStarted = useRef(false);
  const raidRegionPicked = useRef(false);
  const regionalRaids =
    raids?.active
      .filter((raid) => raid.scope === "regional" && raid.regionCode)
      .sort((a, b) =>
        (a.regionName ?? a.name).localeCompare(b.regionName ?? b.name, "fr"),
      ) ?? [];
  const selectedRegionCode = regionalRaids.some(
    (raid) => raid.regionCode === regionCode,
  )
    ? regionCode
    : "";
  const activeRaids =
    raids?.active.filter(
      (raid) => raid.scope !== "regional" || raid.regionCode === regionCode,
    ) ?? [];
  const targetRaid = raids?.active.find(
    (raid) =>
      location.hash === `#raid-${raid.id}` &&
      (!location.state?.pushRaidAt ||
        (raid.status === "active" &&
          raid.expiresAt !== null &&
          Date.parse(raid.expiresAt) > Date.now())),
  );
  const targetRaidId = targetRaid?.id;
  const targetRegion = targetRaid?.regionCode;
  const pushRaidAt = location.state?.pushRaidAt;
  const raidFeedRequestedAt = raids?.requestedAt;
  useEffect(() => {
    if (
      pageActive &&
      location.hash.startsWith("#raid-") &&
      typeof pushRaidAt === "number" &&
      raidFeedRequestedAt !== undefined &&
      raidFeedRequestedAt >= pushRaidAt &&
      !targetRaidId
    ) {
      navigate("/defis", { replace: true });
    }
  }, [
    pageActive,
    location.hash,
    navigate,
    pushRaidAt,
    raidFeedRequestedAt,
    targetRaidId,
  ]);
  useEffect(() => {
    if (pageActive && targetRegion) {
      raidRegionPicked.current = true;
      setDetectedRegion(false);
      setRegionCode(targetRegion);
    }
  }, [pageActive, targetRegion, targetRaidId, location.key]);
  useEffect(() => {
    if (!pageActive || !targetRaidId || historyLocationKey !== null) return;
    const link = `${location.key}:${targetRaidId}`;
    if (scrolledRaidLink.current === link) return;
    const card = document.getElementById(`raid-${targetRaidId}`);
    if (!card) return;
    card.scrollIntoView?.({ block: "nearest" });
    scrolledRaidLink.current = link;
  }, [pageActive, targetRaidId, location.key, regionCode, historyLocationKey]);
  const [discoveryOrigin, setDiscoveryOrigin] = useState<
    [number, number] | null
  >(null);
  const [discovery, setDiscovery] = useState<GeneratedQuest | null>();
  const [discoverySearchFailed, setDiscoverySearchFailed] = useState(false);
  const [loop, setLoop] = useState<GeneratedQuest | null>();
  const [routeRefresh, setRouteRefresh] = useState(0);
  const discoveryOffer = offers?.find((offer) => offer.type === "poi");
  const loopOffer = offers?.find((offer) => offer.type === "loop");
  const needsRaidPosition =
    regionalRaids.length > 0 &&
    !regionCode &&
    !raidRegionPicked.current &&
    !raidRegionLookupStarted.current;
  const { position, status: gpsStatus } = useGeolocationTracker(
    pageActive &&
      (needsRaidPosition ||
        (sport !== "swim" &&
          !checking &&
          !quotaError &&
          attempt?.status !== "active" &&
          attempt?.status !== "completed")),
  );
  useEffect(() => {
    if (
      !pageActive ||
      !needsRaidPosition ||
      !position ||
      raidRegionPicked.current ||
      raidRegionLookupStarted.current
    )
      return;

    raidRegionLookupStarted.current = true;
    void apiClient
      .locateRaidRegion(...position.coords, AbortSignal.timeout(8000))
      .then((code) => {
        if (raidRegionPicked.current) return;
        if (code) {
          setRegionCode(code);
          setDetectedRegion(true);
        } else setRegionNotDetected(true);
      })
      .catch(() => {
        if (!raidRegionPicked.current) setRegionNotDetected(true);
      });
  }, [pageActive, needsRaidPosition, position]);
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
    if (
      pageActive &&
      !discoveryOrigin &&
      position &&
      position.accuracy !== null &&
      position.accuracy <= 50
    ) {
      setDiscoveryOrigin(position.coords);
    }
  }, [discoveryOrigin, pageActive, position]);

  useEffect(() => {
    if (
      !discoveryOrigin ||
      !discoveryOffer?.difficulty ||
      !loopOffer?.difficulty
    )
      return;
    let current = true;
    setDiscovery(undefined);
    setDiscoverySearchFailed(false);
    setLoop(undefined);
    const token = import.meta.env.VITE_MAPBOX_TOKEN;
    void findDailyQuestRoute(
      "poi",
      discoveryOrigin,
      discoveryOffer.targetMeters / 1000,
      token,
      profile,
      {
        difficulty: discoveryOffer.difficulty,
        rewardXp: discoveryOffer.rewardXp,
      },
    ).then(
      (quest) => {
        if (current) setDiscovery(quest);
      },
      () => {
        if (current) {
          setDiscoverySearchFailed(true);
          setDiscovery(null);
        }
      },
    );
    void findDailyQuestRoute(
      "loop",
      discoveryOrigin,
      loopOffer.targetMeters / 1000,
      token,
      profile,
      { difficulty: loopOffer.difficulty, rewardXp: loopOffer.rewardXp },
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
  }, [
    discoveryOrigin,
    discoveryOffer,
    loopOffer,
    routeRefresh,
    sport,
    profile,
  ]);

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
    const now = new Date();
    const nextDay = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + 1,
    );
    const remaining =
      attempt?.status === "active"
        ? Math.min(attempt.expiresAt, nextDay) - now.getTime()
        : nextDay - now.getTime();
    const timer = window.setTimeout(
      refreshQuota,
      remaining > 0 ? remaining : 1000,
    );
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.clearTimeout(timer);
    };
  }, [attempt, location.pathname, refresh]);

  const hasLaunchPosition = (limit: number) =>
    gpsStatus !== "denied" &&
    position !== null &&
    position.accuracy !== null &&
    position.accuracy <= limit &&
    Date.now() - position.timestamp <= 15_000;

  const launch = async (
    option: (typeof questOptions)[number],
  ): Promise<void> => {
    if (busy || sport === "swim") return;
    setError(null);
    if (!hasLaunchPosition(option.type === "distance" ? 25 : 50)) {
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
      const offer = offers?.find((item) => item.type === option.type);
      if (!offer) return;
      const quest =
        option.type === "loop"
          ? loop
          : option.type === "poi"
            ? discovery
            : await generateRandomQuest({
                userLocation: position?.coords ?? [0, 0],
                preferredType: "distance",
                targetDistanceKm: offer.targetMeters / 1000,
                dailyReward: offer.difficulty
                  ? { difficulty: offer.difficulty, rewardXp: offer.rewardXp }
                  : undefined,
                profile,
              });
      if (!quest) return;
      await startDailyQuest(quest, sport);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Défi indisponible. Réessaie.",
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

  const startDailyQuest = async (
    quest: GeneratedQuest,
    questSport: SportType,
  ): Promise<void> => {
    if (quest.type === "linear") return;
    const goal =
      quest.type === "distance"
        ? { type: quest.type, meters: quest.targetDistanceMeters! }
        : { type: quest.type, checkpoints: getQuestCheckpoints(quest) };
    const timeLimit = getQuestTimeLimitSeconds(quest);
    const attempt = await apiClient.startDailyQuest(
      goal,
      Math.min(
        14_400,
        Math.ceil(
          timeLimit *
            (questSport === "hike" || questSport === "trail"
              ? 1.3
              : questSport === "walk"
                ? 1.15
                : 1),
        ),
      ),
      questSport,
      quest.origin,
    );
    const dailyQuest = {
      ...quest,
      id: attempt.id,
      difficulty: attempt.difficulty ?? quest.difficulty,
      xpReward: attempt.rewardXp ?? 0,
      attempt,
    };
    if (playerId)
      await saveQuestProgress(playerId, dailyQuest, []).catch(() => undefined);
    navigate("/enregistrer", {
      state: { dailyQuest },
    });
  };

  const startSwim = async (): Promise<void> => {
    if (!swimOffer) return;
    setBusy(true);
    setError(null);
    try {
      setAttempt(
        await apiClient.startDailyQuest(
          { type: "swim", meters: swimOffer.targetMeters },
          3600,
          "swim",
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Défi indisponible.");
      setRefresh((value) => value + 1);
    } finally {
      setBusy(false);
    }
  };

  const syncSwim = async (): Promise<void> => {
    if (!playerId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importWatchWorkouts(playerId);
      if (result.state === "skipped" || result.failed)
        setError(
          "Impossible de synchroniser la montre. Vérifie la connexion et réessaie.",
        );
    } catch {
      setError("Impossible de synchroniser la montre. Réessaie.");
    } finally {
      setRefresh((value) => value + 1);
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar title="Défis" />

      <IonContent className="sq-defis-content">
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
              Défis du jour
              {!checking && !quotaError && attempt?.status !== "completed" && (
                <span
                  className="sq-defis-quest-dot"
                  role="img"
                  aria-label="Défi du jour à réaliser"
                />
              )}
            </h2>
            <p className="sq-defis-quest-metrics">
              Choisis un défi. La carte te guide, et seule une réussite compte
              pour aujourd’hui.
            </p>
            {checking && (
              <p className="sq-defis-quest-status" role="status">
                Chargement des défis du jour…
              </p>
            )}
            {quotaError && (
              <div className="sq-defis-quest-status" role="alert">
                Impossible de vérifier l’état de tes défis du jour.{" "}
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
                {attempt.xpEarned === undefined
                  ? "Tu as réussi ton défi du jour."
                  : `Défi réussi · ${formatProgressPoints(attempt.xpEarned, { signed: true })}`}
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
                  <strong>{resume?.quest.title ?? "Défi en cours"}</strong>
                  <span>
                    {attempt?.sport === "swim"
                      ? `Nage ${attempt.goal?.type === "swim" ? `${formatMetricNumber(attempt.goal.meters)} m ` : ""}avec ta montre, puis synchronise ta séance.`
                      : resume
                        ? "Ton chrono continue pendant la pause du suivi."
                        : "Le suivi est disponible sur l’appareil où tu as démarré."}
                  </span>
                  {resume && (
                    <ActivityTrace
                      coordinates={resume.quest.route.coordinates}
                      label={`Tracé : ${resume.quest.title}`}
                    />
                  )}
                  {attempt?.difficulty && (
                    <QuestDifficultyBadge
                      difficulty={attempt.difficulty}
                      label={attempt.difficultyLabel}
                    />
                  )}
                  {attempt?.sport === "swim" && (
                    <button
                      type="button"
                      className="sq-button-primary"
                      disabled={busy || !watchLinked}
                      onClick={() => void syncSwim()}
                    >
                      Synchroniser la montre
                    </button>
                  )}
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
                      Reprendre le défi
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
                  : "Démarrage du défi…"}
              </p>
            )}
            {!pendingProof &&
              !resume &&
              attempt?.status !== "active" &&
              attempt?.status !== "completed" && (
                <div className="sq-defis-quests-list">
                  <label className="sq-defis-sport">
                    <span>Sport du défi</span>
                    <select
                      value={sport}
                      disabled={busy}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        if (value === sport) return;
                        if (
                          !isRecordableSport(value) &&
                          !(watchLinked && value === "swim")
                        )
                          return;
                        setDiscovery(undefined);
                        setLoop(undefined);
                        setSelectedSport(value);
                      }}
                    >
                      {RECORDABLE_SPORTS.map(({ id, label }) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                      {watchLinked && <option value="swim">Natation</option>}
                    </select>
                  </label>
                  {offersFailed && (
                    <p role="status">
                      Offres du jour indisponibles.{" "}
                      <button
                        type="button"
                        onClick={() => setRefresh((value) => value + 1)}
                      >
                        Réessayer
                      </button>
                    </p>
                  )}
                  {sport === "swim" ? (
                    <article className="sq-card sq-defis-current-quest">
                      <strong>
                        Natation
                        {swimOffer &&
                          ` · ${formatMetricNumber(swimOffer.targetMeters)} m · ${formatProgressPoints(swimOffer.rewardXp, { signed: true })}`}
                      </strong>
                      <span>
                        Démarre le défi avant de nager. Tu as jusqu’à une heure
                        pour terminer ta séance.
                      </span>
                      <button
                        type="button"
                        className="sq-button-primary"
                        disabled={busy || checking || quotaError || !swimOffer}
                        onClick={() => void startSwim()}
                      >
                        Lancer le défi de natation
                      </button>
                    </article>
                  ) : (
                    questOptions.map((option) => {
                      const offer = offers?.find(
                        (item) => item.type === option.type,
                      );
                      const route = option.type === "loop" ? loop : discovery;
                      const targetKm = (offer?.targetMeters ?? 0) / 1000;
                      const requiresRoute = option.type !== "distance";
                      const ready =
                        Boolean(offer) && (!requiresRoute || Boolean(route));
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
                            <div className="sq-defis-quest-heading">
                              <h3 className="sq-defis-quest-name">
                                {option.title}
                              </h3>
                            </div>
                            <p className="sq-defis-quest-metrics">
                              {option.type === "poi" && route?.targetPoiName
                                ? `Rejoins ${route.targetPoiName}.`
                                : option.description}
                            </p>
                            {offer && (
                              <p className="sq-defis-quest-meta">
                                {offer.difficulty && (
                                  <QuestDifficultyBadge
                                    difficulty={offer.difficulty}
                                    label={offer.label}
                                  />
                                )}
                                {requiresRoute && route && (
                                  <span>
                                    {route.route.distanceKm.toLocaleString(
                                      "fr-FR",
                                    )}{" "}
                                    km
                                    {option.type === "poi" ? " aller" : ""}
                                    <small>
                                      {route.route.durationMinutes} min estimées
                                    </small>
                                  </span>
                                )}
                                {!requiresRoute && (
                                  <span>
                                    {targetKm.toLocaleString("fr-FR")} km à
                                    parcourir
                                  </span>
                                )}
                                {requiresRoute && !route && (
                                  <span>
                                    Objectif :{" "}
                                    {targetKm.toLocaleString("fr-FR")} km
                                    {option.type === "poi" ? " aller" : ""}
                                  </span>
                                )}
                                <span className="sq-defis-quest-xp">
                                  <AbbreviatedText
                                    short={formatProgressPoints(
                                      offer.rewardXp,
                                      { form: "short", signed: true },
                                    )}
                                    long={formatProgressPoints(offer.rewardXp, {
                                      signed: true,
                                    })}
                                  />
                                </span>
                              </p>
                            )}
                            {option.type === "distance" &&
                              !hasLaunchPosition(25) && (
                                <p className="sq-defis-quest-metrics">
                                  En attente d’une position GPS précise
                                </p>
                              )}
                            {!ready &&
                              (route === null || gpsStatus === "denied") && (
                                <p className="sq-defis-quest-metrics">
                                  {route === null
                                    ? option.type === "poi" &&
                                      !discoverySearchFailed
                                      ? "Aucun lieu d’intérêt accessible trouvé à proximité."
                                      : option.type === "loop"
                                        ? "Aucun circuit disponible depuis ta position."
                                        : "Impossible de rechercher un lieu pour le moment."
                                    : "Autorise la localisation précise dans les réglages."}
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
                                Départ à{" "}
                                {formatMetricNumber(
                                  Math.round(departureMeters),
                                )}{" "}
                                m.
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
                              (!ready && requiresRoute) || farFromDeparture
                                ? undefined
                                : `Lancer le défi : ${option.title}`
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
                                : !ready && requiresRoute
                                  ? gpsStatus === "denied"
                                    ? "GPS indisponible"
                                    : discoveryOrigin
                                      ? "Recherche du tracé…"
                                      : "En attente du GPS…"
                                  : "Lancer le défi"}
                          </button>
                          {requiresRoute && route && (
                            <QuestTracePreview
                              className="sq-defis-route-preview"
                              coordinates={route.route.coordinates}
                              distanceKm={route.route.distanceKm}
                              elevationMeters={Math.round(
                                route.route.elevationGain,
                              )}
                            />
                          )}
                          {option.type === "poi" && route?.returnRoute && (
                            <>
                              <p className="sq-defis-quest-metrics">
                                Aller-retour facultatif ·{" "}
                                {(
                                  route.route.distanceKm +
                                  route.returnRoute.distanceKm
                                ).toLocaleString("fr-FR", {
                                  maximumFractionDigits: 2,
                                })}{" "}
                                km
                              </p>
                              <QuestTracePreview
                                className="sq-defis-route-preview"
                                coordinates={route.returnRoute.coordinates}
                                distanceKm={route.returnRoute.distanceKm}
                                elevationMeters={Math.round(
                                  route.returnRoute.elevationGain,
                                )}
                              />
                            </>
                          )}
                        </article>
                      );
                    })
                  )}
                </div>
              )}
          </section>
          <section
            className="sq-defis-raids-section"
            aria-labelledby="raid-heading"
          >
            <div className="sq-defis-raid-heading">
              <h2 id="raid-heading" className="sq-defis-section-title">
                Défis collectifs
              </h2>
              <button
                type="button"
                className="sq-button-secondary"
                aria-haspopup="dialog"
                onClick={() => setHistoryLocationKey(location.key)}
              >
                Historique
              </button>
            </div>
            <p className="sq-defis-quest-metrics">
              Course, vélo et natation contribuent à l’objectif commun.
            </p>
            {!raids && !raidFeedFailed && (
              <p role="status">Chargement des défis collectifs…</p>
            )}
            {raidFeedFailed && (
              <div className="sq-defis-raid-feedback">
                <p role="status">
                  {raids
                    ? "Impossible d’actualiser les défis collectifs."
                    : "Défis collectifs indisponibles pour le moment."}
                </p>
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={retryRaidFeed}
                >
                  Réessayer
                </button>
              </div>
            )}
            {!raidFeedFailed && raids?.active.length === 0 && (
              <p role="status">Aucun défi collectif disponible.</p>
            )}
            {(["national", "regional", "event"] as const).map((scope) => {
              const isRegional = scope === "regional";
              const matchesScope = (raid: { scope?: string | null }) =>
                (raid.scope ?? "event") === scope;
              const active = activeRaids.filter(matchesScope);
              // Le bloc régional attend le flux : pas de liste vide pendant le
              // chargement, après un échec sans données, ni sans aucun défi.
              if (isRegional ? !raids?.active.length : active.length === 0)
                return null;
              return (
                <section
                  key={scope}
                  className="sq-defis-raid-group"
                  aria-labelledby={`raid-${scope}-heading`}
                >
                  <h3 id={`raid-${scope}-heading`}>
                    {isRegional
                      ? "Régional"
                      : scope === "event"
                        ? "Événements"
                        : "National"}
                  </h3>
                  {isRegional && regionalRaids.length === 0 && (
                    <p className="sq-defis-quest-metrics">
                      Aucun défi régional disponible.
                    </p>
                  )}
                  {isRegional && regionalRaids.length > 0 && (
                    <div className="sq-defis-raid-region">
                      <label htmlFor="raid-region">
                        Région du défi collectif
                      </label>
                      <select
                        id="raid-region"
                        value={selectedRegionCode}
                        onChange={(event) => {
                          raidRegionPicked.current = true;
                          setDetectedRegion(false);
                          setRegionNotDetected(false);
                          setRegionCode(event.currentTarget.value);
                        }}
                      >
                        <option value="">Choisir une région</option>
                        {regionalRaids.map((raid) => (
                          <option key={raid.id} value={raid.regionCode ?? ""}>
                            {raid.regionName ?? raid.name}
                          </option>
                        ))}
                      </select>
                      {detectedRegion && selectedRegionCode && (
                        <span className="sq-defis-quest-metrics" role="status">
                          Région détectée
                        </span>
                      )}
                      {regionNotDetected && !selectedRegionCode && (
                        <span className="sq-defis-quest-metrics" role="status">
                          Région non détectée : choisis-la dans la liste.
                        </span>
                      )}
                    </div>
                  )}
                  {active.map((raid) => (
                    <div id={`raid-${raid.id}`} key={raid.id}>
                      <RaidBossBanner
                        name={raid.name}
                        status={raid.status}
                        scope={raid.scope}
                        regionCode={raid.regionCode}
                        imageUrl={
                          raid.imageUrl
                            ? apiClient.resolveUrl(raid.imageUrl)
                            : undefined
                        }
                        location={`Ta contribution : ${formatChallengePoints(raid.personalDamage)}`}
                        currentHp={raid.currentHealth}
                        maxHp={raid.maxHealth}
                        sensitivities={[
                          (raid.runWeight ?? 1) > 1 ? "Course favorisée" : "",
                          (raid.bikeWeight ?? 1) > 1 ? "Vélo favorisé" : "",
                          (raid.swimWeight ?? 1) > 1
                            ? "Natation favorisée"
                            : "",
                          (raid.elevationWeight ?? 0) > 0
                            ? "Bonus en montée"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        endsIn={
                          raid.status === "completed"
                            ? raid.expiresAt
                              ? `Nouveau défi dans ${formatRaidCountdown(raid.expiresAt)}`
                              : ""
                            : raid.expiresAt && raid.scope
                              ? `Fin dans ${formatRaidCountdown(raid.expiresAt)}`
                              : raid.expiresAt
                                ? new Date(raid.expiresAt).toLocaleString(
                                    "fr-FR",
                                    {
                                      timeZone: "Europe/Paris",
                                    },
                                  )
                                : "Sans échéance"
                        }
                      />
                    </div>
                  ))}
                </section>
              );
            })}
            {/* Un défi national ou régional affiche une silhouette, un autre
                peut porter une photo : les deux ont une source à créditer. */}
            {activeRaids.some((raid) => raid.imageUrl || raid.scope) && (
              <button
                type="button"
                className="sq-defis-raid-credits"
                aria-haspopup="dialog"
                onClick={() => setCreditsOpen(true)}
              >
                Crédits
              </button>
            )}
          </section>
        </main>
        <CollectiveChallengeCredits
          isOpen={pageActive && creditsOpen}
          onClose={() => setCreditsOpen(false)}
        />
        <CollectiveChallengeHistory
          key={playerId}
          isOpen={pageActive && historyLocationKey === location.key}
          onClose={() => setHistoryLocationKey(null)}
        />
        <IonAlert
          isOpen={confirmAbandon}
          header="Abandonner la tentative ?"
          message="Ta progression sera perdue, mais tu pourras lancer un autre défi aujourd’hui."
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
    </>
  );
};

export default Defis;
