import { IonAlert, IonContent, IonIcon } from "@ionic/react";
import {
  closeCircleOutline,
  locateOutline,
  buildOutline,
} from "ionicons/icons";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AbbreviatedText from "../../components/AbbreviatedText";
import RollingNumber from "../../components/RollingNumber";
import WorkoutMapHud from "../recording/WorkoutMapHud";
import { useToasts } from "../../hooks/useToasts";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { formatProgressPoints } from "../../services/progressPoints";
import {
  collectiveChallengeStatus,
  estimatedContributionStatus,
} from "../../services/collectiveChallenge";
import "mapbox-gl/dist/mapbox-gl.css";
import { PoiResult } from "../../services/mapboxGeocoding";
import QuestRunHud from "../../components/QuestRunHud";
import GeolocationDebugConsole from "../../components/GeolocationDebugConsole";
import LivePaceMetric from "../../components/LivePaceMetric";
import SportPicker from "../../components/SportPicker";
import type { SportType } from "../../services/activityStats";
import type { RecordingSnapshot } from "../recording/workoutRecording";
import {
  isRecordableSport,
  paceToSpeedKmh,
  readLastSport,
  saveLastSport,
  usesSpeed,
} from "../../services/workoutSport";
import { sportLabel } from "../../services/friendActivityFormat";
import { estimateOutingXp } from "../../services/xpRules";
import { levelProgress } from "../../services/playerLevel";
import {
  NEW_WORKOUT_PATH,
  setWorkoutInProgress,
} from "../../hooks/useWorkoutInProgress";
import type {
  GuideRoute,
  WorkoutLaunchState,
} from "../recording/SportSelection";
import {
  paceAlertDisplayLabel,
  type PaceAlertConfig,
} from "../../services/paceAlert";
import {
  GeneratedQuest,
  generateRandomQuest,
} from "../../services/questGenerator";
import { useActiveWorkout } from "../recording/useActiveWorkout";
import { apiClient, type DailyQuestFix } from "../../services/apiClient";
import { AuthContext } from "../../auth/authContext";
import {
  appendRaidSamples,
  enqueueActivity,
  RAID_RECEIPT,
  RAID_PENDING,
  syncRaidOutbox,
} from "../../services/workoutOutbox";
import type { RaidReceipt, RaidSample, RaidSport } from "../../data/liveRaid";
import { useRaidFeed } from "../../hooks/useRaidFeed";
import { estimateRaidDamage } from "../../services/raidEstimate";
import { useContext } from "react";
import { getLivePaceCaption } from "../../services/livePacePresentation";
import { createActivityPayload } from "../../services/activityPayload";
import { DEFAULT_MAP_CENTER, useWorkoutMap } from "./useWorkoutMap";
import "./Map.css";

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Distance de la sortie en cours, au décamètre et avec la virgule : « 1,25 ». */
function formatLiveKilometers(distanceKm: number): string {
  return formatMetricNumber(distanceKm, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const MapPage: React.FC = () => {
  // Navigation & Auto-Start depuis l'accueil
  const location = useLocation();
  const navigate = useNavigate();
  // Ionic garde les pages montées : seuls les effets de l'onglet visible travaillent.
  const pageActive = location.pathname === "/enregistrer";
  // Vrai entre la fin d'une sauvegarde et l'arrivée sur le profil (navigation en transition).
  const leavingRecordingRef = useRef(false);

  // Quêtes procédurales & défis
  const [activeQuest, setActiveQuest] = useState<GeneratedQuest | null>(null);
  // Parcours de la bibliothèque suivi pendant la sortie (tracé affiché sur la carte).
  const [guideRoute, setGuideRoute] = useState<GuideRoute | null>(null);
  const [resumedFixes, setResumedFixes] = useState<DailyQuestFix[]>([]);

  // Sport de la sortie : il fixe aussi le seuil de saut GPS de l'enregistrement.
  const [sport, setSport] = useState<SportType>(readLastSport);
  const changeSport = useCallback((next: SportType) => {
    setSport(next);
    saveLastSport(next);
  }, []);
  const recordedSport = activeQuest
    ? (activeQuest.attempt?.sport ?? "run")
    : sport;

  // Alerte d'allure choisie au lancement (null = pas d'alerte pour cette sortie).
  const [paceAlert, setPaceAlert] = useState<PaceAlertConfig | null>(null);

  // État de course & Télémétrie unifiée (avec quête ou libre)
  const workout = useActiveWorkout(
    activeQuest,
    pageActive,
    recordedSport,
    paceAlert,
  );
  const latestWorkoutRef = useRef(workout);
  latestWorkoutRef.current = workout;
  const [workoutSegment, setWorkoutSegment] = useState<"map" | "stats">("map");
  const [workoutFinishedModal, setWorkoutFinishedModal] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const { showToast } = useToasts();
  const savingRef = useRef(false);
  const accountPlayer = useContext(AuthContext)?.player;
  const playerId = accountPlayer?.id;
  const [raidTarget, setRaidTarget] = useState<string | null>(null);
  const [raidPending, setRaidPending] = useState(false);
  const liveRaids = useRaidFeed(playerId, false, pageActive).feed?.active;
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [raidEstimate, setRaidEstimate] = useState(0);
  const [raidWriteTick, setRaidWriteTick] = useState(0);
  const raidRecording = useRef<{
    playerId: string;
    session: number;
    id: string;
    copied: number;
    writing?: boolean;
    last?: RaidSample;
  }>(null);
  // Les raids ne connaissent que course, vélo et natation : le trail et le ski de fond
  // comptent comme une course, le VTT comme du vélo.
  const raidSport: RaidSport | null =
    recordedSport === "trail" || recordedSport === "cross-country-ski"
      ? "run"
      : recordedSport === "mtb"
        ? "bike"
        : recordedSport === "run" ||
            recordedSport === "bike" ||
            recordedSport === "swim"
          ? recordedSport
          : null;
  const { recordingSessionId, recordingSnapshot, status } = workout.metrics;
  const samples = recordingSnapshot?.recording.samples;
  const segments = recordingSnapshot?.recording.segments;
  // L'onglet « Enregistrer » et l'accueil ramènent à une sortie ou quête en cours
  // au lieu du choix du sport.
  const sessionInProgress = status !== "idle" || activeQuest !== null;
  useEffect(() => {
    setWorkoutInProgress(sessionInProgress);
  }, [sessionInProgress]);
  useEffect(() => () => setWorkoutInProgress(false), []);
  useEffect(() => {
    const networkChanged = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", networkChanged);
    window.addEventListener("offline", networkChanged);
    return () => {
      window.removeEventListener("online", networkChanged);
      window.removeEventListener("offline", networkChanged);
    };
  }, []);
  useEffect(() => {
    if (!playerId || !raidSport || !samples?.length || !segments) return;
    const version = apiClient.authSessionVersion;
    const isCurrent = () => version === apiClient.authSessionVersion;
    if (
      raidRecording.current?.session !== recordingSessionId ||
      raidRecording.current.playerId !== playerId
    ) {
      raidRecording.current = {
        playerId,
        session: recordingSessionId,
        id: crypto.randomUUID(),
        copied: 0,
      };
      setRaidEstimate(0);
      setRaidTarget(null);
      setRaidPending(false);
    }
    const recording = raidRecording.current;
    if (recording.writing || recording.copied >= samples.length) return;
    const fresh = segments.flatMap((segment, period) =>
      segment.sampleIndices.flatMap((index) => {
        const sample = samples[index];
        return index >= recording.copied &&
          sample.source === "gps" &&
          sample.horizontalAccuracyMeters !== null
          ? [
              {
                latitude: sample.latitude,
                longitude: sample.longitude,
                recordedAt: new Date(sample.timestampMs).toISOString(),
                accuracyM: sample.horizontalAccuracyMeters,
                altitudeM: sample.altitudeMeters ?? undefined,
                period,
              },
            ]
          : [];
      }),
    );
    recording.writing = true;
    const persist = fresh.length
      ? appendRaidSamples(playerId, recording.id, raidSport, fresh)
      : Promise.resolve();
    void persist
      .then(() => {
        recording.copied = samples.length;
        recording.writing = false;
        if (!isCurrent() || raidRecording.current !== recording) return;
        let estimate = 0;
        for (const sample of fresh) {
          if (offline && liveRaids && recording.last)
            estimate += estimateRaidDamage(recording.last, sample, liveRaids);
          recording.last = sample;
        }
        if (estimate) setRaidEstimate((value) => value + estimate);
        setRaidWriteTick((value) => value + 1);
        if (status === "finished")
          void syncRaidOutbox(playerId, isCurrent).catch(() => undefined);
      })
      .catch(() => {
        recording.writing = false;
        showToast({
          message:
            "La contribution au défi collectif n’a pas pu être enregistrée.",
          tone: "error",
        });
        window.setTimeout(() => {
          if (isCurrent() && raidRecording.current === recording)
            setRaidWriteTick((value) => value + 1);
        }, 5000);
      });
  }, [
    playerId,
    samples,
    segments,
    recordingSessionId,
    raidSport,
    status,
    showToast,
    offline,
    liveRaids,
    raidWriteTick,
  ]);
  useEffect(() => {
    const onReceipt = (event: Event) => {
      const receipt = (
        event as CustomEvent<RaidReceipt & { recordingId: string }>
      ).detail;
      if (receipt.recordingId === raidRecording.current?.id) {
        setRaidPending(false);
        setRaidTarget(receipt.targetRaidId);
        setRaidEstimate(0);
      }
    };
    const onPending = (event: Event) => {
      if (
        (event as CustomEvent<{ recordingId: string }>).detail.recordingId ===
        raidRecording.current?.id
      ) {
        setRaidPending(true);
      }
    };
    window.addEventListener(RAID_RECEIPT, onReceipt);
    window.addEventListener(RAID_PENDING, onPending);
    return () => {
      window.removeEventListener(RAID_RECEIPT, onReceipt);
      window.removeEventListener(RAID_PENDING, onPending);
    };
  }, []);

  const speedDisplay = usesSpeed(recordedSport);
  // Estimation (barème au temps actif) ; le serveur fixe les points de progression
  // définitifs à l'enregistrement.
  const estimatedXp =
    status === "idle"
      ? 0
      : estimateOutingXp({
          activityType: recordedSport,
          durationSeconds: workout.metrics.elapsedSeconds,
          distanceMeters: workout.metrics.distanceMeters,
          elevationGainMeters: workout.metrics.elevationGainMeters,
          playerLevel: levelProgress(accountPlayer?.experience ?? 0).level,
        });
  /** « Annuler » dans la fenêtre de fin reprend la course si elle tournait avant « Terminer ». */
  const resumeOnCancelRef = useRef(false);
  /** Heure du clic sur « Terminer » : c'est la fin réelle de la sortie, même si on enregistre après. */
  const finishRequestedAtRef = useRef<number | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  // GPS refusé ou indisponible : le joueur est prévenu au lieu de lancer une course vide.
  const gpsDenied =
    workout.metrics.gpsStatus === "denied" && !workout.metrics.simulating;
  const gpsNotice =
    !workout.metrics.simulating && workout.metrics.gpsError ? (
      <div className="sq-workout-gps-alert" role="alert">
        <p>
          {gpsDenied
            ? "Localisation refusée : autorise Velocity à utiliser ta position (réglages du téléphone ou du navigateur) pour enregistrer ta course."
            : workout.metrics.gpsError}
        </p>
        <button type="button" onClick={workout.retryGps}>
          Réessayer
        </button>
      </div>
    ) : null;

  const handleSaveWorkout = useCallback(
    async (snapshot: RecordingSnapshot | null) => {
      if (savingRef.current || !snapshot) return;
      const savedSessionId =
        latestWorkoutRef.current.metrics.recordingSessionId;
      savingRef.current = true;
      try {
        const payload = createActivityPayload(snapshot, recordedSport);
        if (playerId) {
          await enqueueActivity(playerId, crypto.randomUUID(), payload);
          showToast({
            message: "Sortie enregistrée.",
            tone: "success",
          });
        } else {
          const result = await apiClient.saveActivity(payload);
          showToast({
            message: `Sortie enregistrée ! ${formatProgressPoints(result.xpEarned, { signed: true })}.`,
            tone: "success",
          });
        }
        // On part vers le profil : la page vidée ne doit pas renvoyer au choix du sport.
        leavingRecordingRef.current = true;
        if (
          latestWorkoutRef.current.metrics.recordingSessionId === savedSessionId
        ) {
          latestWorkoutRef.current.resetWorkout();
          setWorkoutSegment("map");
          finishRequestedAtRef.current = null;
          setGuideRoute(null);
        }
        // La sortie apparaît en haut de l'historique (y compris hors ligne, en attente de synchronisation).
        navigate("/profil", { state: { profileTab: "activities" } });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Erreur réseau";
        showToast({
          message: `Échec de sauvegarde (${msg}). Sortie conservée en mémoire : réessaie sans fermer l'application.`,
          tone: "error",
        });
        // La fenêtre revient pour permettre un nouvel essai.
        setWorkoutFinishedModal(true);
      } finally {
        savingRef.current = false;
      }
    },
    [playerId, recordedSport, showToast, navigate],
  );

  /** « Terminer » met la sortie en pause et demande quoi en faire. */
  const openFinishDialog = useCallback(() => {
    finishRequestedAtRef.current ??= Date.now();
    resumeOnCancelRef.current =
      latestWorkoutRef.current.metrics.status === "recording";
    if (resumeOnCancelRef.current) {
      latestWorkoutRef.current.pauseWorkout(finishRequestedAtRef.current);
    }
    setWorkoutFinishedModal(true);
  }, []);

  // POI sélectionné
  const [selectedPoi, setSelectedPoi] = useState<PoiResult | null>(null);

  const [showConfigNotice, setShowConfigNotice] = useState(false);
  const {
    mapContainer,
    mapInstance,
    token,
    loadError,
    dismissLoadError,
    isTrackingUser,
    locateMe: handleLocateMe,
    showRoute,
    clearRoute,
    showQuestDestination,
  } = useWorkoutMap({
    currentPosition: workout.metrics.currentPosition,
    trackSegments: workout.metrics.trackSegments,
    status: workout.metrics.status,
    liveRaids,
    visible: pageActive && workoutSegment === "map",
  });

  const isConfigured = Boolean(token);

  // Démarrage demandé par « Lancer l'activité » (choix du sport) : sport choisi,
  // vue Statistiques, chrono lancé.
  useEffect(() => {
    if (location.pathname !== "/enregistrer") return;
    const state = location.state as Partial<WorkoutLaunchState> | null;
    if (!state?.autoStart) return;
    if (workout.metrics.status === "idle" && !activeQuest) {
      if (isRecordableSport(state.sport)) changeSport(state.sport);
      if (state.view === "stats") setWorkoutSegment("stats");
      if (state.view === "map") setWorkoutSegment("map");
      // Une sortie lancée sans alerte repart sans cible (comportement inchangé).
      setPaceAlert(state.paceAlert ?? null);
      const guide = state.guideRoute;
      if (guide && guide.coordinates.length >= 2) setGuideRoute(guide);
      workout.startWorkout();
    }
    // Demande consommée : un retour arrière ne doit pas relancer une sortie.
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const handleClearPoi = () => {
    setSelectedPoi(null);
  };

  // Tracé du parcours suivi, cadré sur la carte à son lancement ; effacé à la fin
  // de la sortie (enregistrée ou supprimée) ou quand le joueur le masque.
  const guideShownRef = useRef(false);
  useEffect(() => {
    if (!guideRoute) {
      if (guideShownRef.current) {
        guideShownRef.current = false;
        clearRoute();
      }
      return;
    }
    guideShownRef.current = true;
    showRoute(guideRoute.coordinates, true);
  }, [guideRoute, showRoute, clearRoute]);

  // Acceptation d'une quête générée
  const handleAcceptQuest = useCallback(
    (quest: GeneratedQuest) => {
      // Le tracé de la quête remplace celui du parcours : rien à effacer ensuite.
      guideShownRef.current = false;
      setGuideRoute(null);
      setActiveQuest(quest);
      showRoute(quest.route.coordinates, true);
      // Marqueur objectif POI de quête
      if (quest.type === "poi") {
        showQuestDestination(quest.title, quest.destination);
      }
    },
    [showRoute, showQuestDestination],
  );

  useEffect(() => {
    const handoff = location.state as {
      dailyQuest?: GeneratedQuest;
      fixes?: DailyQuestFix[];
    } | null;
    const quest = handoff?.dailyQuest;
    if (!quest?.attempt) return;
    setResumedFixes(handoff?.fixes ?? []);
    handleAcceptQuest(quest);
    navigate(location.pathname + location.search + location.hash, {
      replace: true,
      state: null,
    });
  }, [handleAcceptQuest, location, navigate]);

  // Génération rapide de quête sur commande depuis le panel Admin
  const [isGeneratingAdminQuest, setIsGeneratingAdminQuest] = useState(false);

  // Sans sortie ni quête en cours, /enregistrer renvoie au choix du sport
  // (lien direct, rechargement, retour arrière, sortie abandonnée…).
  // Une demande de lancement (sport ou défi) est d'abord consommée par les effets ci-dessus.
  useEffect(() => {
    if (!pageActive) {
      leavingRecordingRef.current = false;
      return;
    }
    if (
      sessionInProgress ||
      isGeneratingAdminQuest ||
      leavingRecordingRef.current
    ) {
      return;
    }
    const handoff = location.state as {
      autoStart?: boolean;
      dailyQuest?: GeneratedQuest;
    } | null;
    if (handoff?.autoStart || handoff?.dailyQuest) return;
    navigate(NEW_WORKOUT_PATH, { replace: true });
  }, [
    pageActive,
    sessionInProgress,
    isGeneratingAdminQuest,
    location.state,
    navigate,
  ]);

  const handleAdminGenerateQuest = async (
    type: "loop" | "poi",
    distanceKm: number,
  ) => {
    setIsGeneratingAdminQuest(true);
    try {
      // 1. Suppression du chemin et de la quête précédente
      clearRoute();
      setActiveQuest(null);
      workout.resetWorkout();

      // 2. Origine de départ : position du joueur (réelle ou simulée)
      const origin =
        workout.metrics.currentPosition?.coords || DEFAULT_MAP_CENTER;

      // 3. Génération procédurale
      const newQuest = await generateRandomQuest({
        userLocation: origin,
        preferredType: type,
        targetDistanceKm: distanceKm,
        mapboxToken: token,
        mapInstance: mapInstance.current,
      });

      // 4. Lancement direct
      handleAcceptQuest(newQuest);
    } catch (err) {
      console.error("Erreur génération quête admin :", err);
    } finally {
      setIsGeneratingAdminQuest(false);
    }
  };

  const handleAdminClearQuest = () => {
    clearRoute();
    setActiveQuest(null);
    workout.resetWorkout();
  };

  // Le statut du défi collectif ajoute une ou plusieurs lignes sous les onglets :
  // l'écran Statistiques et les bannières de la carte partent du bas réel de la rangée.
  const shellRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const header = headerRef.current;
    if (!shell || !header) return;
    const placeBelowHeader = () =>
      shell.style.setProperty(
        "--map-header-bottom",
        `${header.offsetTop + header.offsetHeight}px`,
      );
    placeBelowHeader();
    const observer = new ResizeObserver(placeBelowHeader);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <IonContent fullscreen className="map-page-content">
        <div ref={shellRef} className="map-shell">
          {workout.metrics.recordingError && (
            <div role="alert">{workout.metrics.recordingError}</div>
          )}
          {/* Conteneur Plein Écran de la Carte Mapbox */}
          <div ref={mapContainer} className="map-mapbox-container" />

          {/* Barre Supérieure Épurée : Sélecteur Statistiques / Carte, puis statut du défi collectif */}
          <div ref={headerRef} className="map-unified-header">
            <div className="map-workout-segment-bar" role="tablist">
              <button
                type="button"
                className={`map-workout-segment-btn ${workoutSegment === "stats" ? "is-active" : ""}`}
                onClick={() => setWorkoutSegment("stats")}
              >
                Statistiques
              </button>
              <button
                type="button"
                className={`map-workout-segment-btn ${workoutSegment === "map" ? "is-active" : ""}`}
                onClick={() => setWorkoutSegment("map")}
              >
                Carte GPS
              </button>
            </div>
            {status === "recording" &&
              liveRaids
                ?.filter((raid) => raid.id === raidTarget)
                .map((raid) => (
                  <div
                    key={raid.id}
                    role="status"
                    className="map-workout-challenge-status"
                  >
                    {collectiveChallengeStatus(raid)}
                  </div>
                ))}
            {status === "recording" && raidSport && offline && (
              <div role="status" className="map-workout-challenge-status">
                {liveRaids?.length
                  ? estimatedContributionStatus(raidEstimate)
                  : "Vérification à la reconnexion"}
              </div>
            )}
            {status === "recording" && !offline && raidPending && (
              <div role="status" className="map-workout-challenge-status">
                Contribution en attente de validation
              </div>
            )}
          </div>

          {/* Parcours de la bibliothèque suivi pendant la sortie */}
          {guideRoute && workoutSegment === "map" && (
            <div className="map-selected-poi-banner" role="status">
              <div className="selected-poi-text">
                <span className="selected-poi-badge">🧭 Parcours suivi</span>
                <strong>{guideRoute.title}</strong>
              </div>
              <button
                type="button"
                className="clear-pill-btn"
                onClick={() => setGuideRoute(null)}
                aria-label="Masquer le parcours"
                title="Masquer le parcours"
              >
                <IonIcon icon={closeCircleOutline} />
              </button>
            </div>
          )}

          {/* Fiche Point d'Intérêt sélectionné */}
          {selectedPoi && workoutSegment === "map" && (
            <div className="map-selected-poi-banner">
              <div className="selected-poi-text">
                <span className="selected-poi-badge">📍 Point d'intérêt</span>
                <strong>{selectedPoi.name}</strong>
                {selectedPoi.placeName && <span>{selectedPoi.placeName}</span>}
              </div>
              <button
                type="button"
                className="clear-pill-btn"
                onClick={handleClearPoi}
                title="Fermer"
              >
                <IonIcon icon={closeCircleOutline} />
              </button>
            </div>
          )}

          {/* Écran Plein Format Statistiques */}
          {workoutSegment === "stats" && (
            <div className="sq-workout-stats-screen">
              <div className="sq-workout-stats-header">
                <span className="sq-workout-activity-label">
                  {sportLabel(recordedSport)}
                </span>
                <div
                  style={{ display: "flex", gap: "8px", alignItems: "center" }}
                >
                  {workout.metrics.status === "recording" && (
                    <span
                      className={`sq-gps-quality-badge quality-${workout.metrics.gpsQuality}`}
                      title={
                        workout.metrics.currentPosition
                          ? `Précision GPS : ${workout.metrics.currentPosition.accuracy === null ? "inconnue" : `${Math.round(workout.metrics.currentPosition.accuracy)} m`}`
                          : "Recherche du signal GPS..."
                      }
                    >
                      <span className="sq-gps-dot-indicator" />
                      {workout.metrics.gpsQuality === "optimal"
                        ? "GPS Optimal"
                        : workout.metrics.gpsQuality === "weak"
                          ? "GPS Faible"
                          : "Recherche GPS"}
                    </span>
                  )}
                  <span
                    className={`sq-workout-status-badge ${
                      workout.metrics.status === "recording"
                        ? "status-recording"
                        : workout.metrics.status === "paused"
                          ? "status-paused"
                          : "status-idle"
                    }`}
                  >
                    {workout.metrics.status === "recording"
                      ? "En cours"
                      : workout.metrics.status === "paused"
                        ? "En pause"
                        : "Prêt"}
                  </span>
                </div>
              </div>

              {workout.metrics.paceAlert.config && (
                <div
                  className="sq-card sq-pace-alert-live"
                  role="status"
                  aria-live="polite"
                >
                  <div className="sq-pace-alert-live-head">
                    <span className="sq-workout-stat-lbl">
                      Alerte {speedDisplay ? "vitesse" : "allure"} ·{" "}
                      {workout.metrics.paceAlert.config.label}
                    </span>
                    <button
                      type="button"
                      className="sq-pace-alert-live-toggle"
                      onClick={workout.togglePaceAlert}
                    >
                      {workout.metrics.paceAlert.enabled
                        ? "Couper"
                        : "Réactiver"}
                    </button>
                  </div>
                  <strong
                    className={`sq-pace-alert-live-zone zone-${workout.metrics.paceAlert.zone ?? "off"}`}
                  >
                    {!workout.metrics.paceAlert.enabled
                      ? "Alerte coupée"
                      : workout.metrics.paceAlert.zone === null
                        ? "En attente du GPS"
                        : paceAlertDisplayLabel(
                            workout.metrics.paceAlert.zone,
                            speedDisplay,
                          )}
                  </strong>
                  <p className="sq-pace-alert-live-help">
                    Trop vite : 2 pulsations à 1 s d'écart, toutes les 3 s. Trop
                    lent : 1 pulsation longue, toutes les 3 s.
                  </p>
                </div>
              )}

              <div className="sq-workout-realtime-pace">
                <span className="sq-workout-pace-label">
                  {speedDisplay ? "Vitesse" : "Rythme réel"}
                </span>
                <div className="sq-workout-pace-value sq-tabular">
                  {workout.metrics.status === "idle"
                    ? speedDisplay
                      ? "--"
                      : "--:--"
                    : speedDisplay
                      ? paceToSpeedKmh(workout.metrics.paceMinPerKm)
                      : workout.metrics.paceMinPerKm}
                </div>
                <span className="sq-workout-pace-unit">
                  {speedDisplay
                    ? "km/h"
                    : getLivePaceCaption(workout.metrics.paceState)}
                </span>
              </div>

              <div className="sq-workout-stats-grid">
                <div className="sq-card sq-workout-stat-card">
                  <span className="sq-workout-stat-val sq-tabular">
                    <RollingNumber
                      text={
                        workout.metrics.status !== "idle"
                          ? formatLiveKilometers(workout.metrics.distanceKm)
                          : "0,00"
                      }
                      direction="up"
                    />{" "}
                    km
                  </span>
                  <span className="sq-workout-stat-lbl">Distance</span>
                </div>
                <div className="sq-card sq-workout-stat-card">
                  <span className="sq-workout-stat-val sq-tabular">
                    <RollingNumber
                      text={
                        workout.metrics.status !== "idle"
                          ? formatDuration(workout.metrics.elapsedSeconds)
                          : "00:00"
                      }
                      direction="up"
                    />
                  </span>
                  <span className="sq-workout-stat-lbl">Temps</span>
                </div>
                <div className="sq-card sq-workout-stat-card">
                  <span className="sq-workout-stat-val sq-tabular">
                    {workout.metrics.status !== "idle"
                      ? workout.metrics.elevationGainMeters
                      : 0}{" "}
                    m
                  </span>
                  <span className="sq-workout-stat-lbl">Dénivelé</span>
                </div>
                <div className="sq-card sq-workout-stat-card">
                  <span className="sq-workout-stat-val sq-tabular">
                    <AbbreviatedText
                      short={formatProgressPoints(estimatedXp, {
                        form: "short",
                        signed: true,
                      })}
                      long={formatProgressPoints(estimatedXp, { signed: true })}
                    />
                  </span>
                  <span className="sq-workout-stat-lbl">
                    Progression estimée
                  </span>
                </div>
              </div>

              {gpsNotice}
              {!activeQuest && workout.metrics.status === "idle" && (
                <SportPicker value={sport} onChange={changeSport} />
              )}
              <div className="sq-workout-actions-row">
                {workout.metrics.status === "idle" ? (
                  <button
                    type="button"
                    className="sq-button-primary sq-workout-action-btn"
                    onClick={workout.startWorkout}
                    disabled={gpsDenied}
                    style={{ flex: 1 }}
                  >
                    Démarrer la course
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="sq-button-secondary sq-workout-action-btn"
                      onClick={
                        workout.metrics.status === "paused"
                          ? workout.resumeWorkout
                          : () => workout.pauseWorkout()
                      }
                    >
                      {workout.metrics.status === "paused"
                        ? "Reprendre"
                        : "Pause"}
                    </button>
                    <button
                      type="button"
                      className="sq-button-primary sq-workout-action-btn"
                      onClick={openFinishDialog}
                    >
                      Terminer
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Suivi HUD de Quête Active Unifié */}
          {activeQuest && (
            <QuestRunHud
              key={activeQuest.id}
              quest={activeQuest}
              resumedFixes={activeQuest.attempt ? resumedFixes : undefined}
              map={mapInstance.current}
              currentPosition={workout.metrics.currentPosition}
              trackingStatus={workout.metrics.gpsStatus}
              trackingError={workout.metrics.gpsError}
              simulating={workout.metrics.simulating}
              showDebugConsole={false}
              onFinish={() => {
                setActiveQuest(null);
                clearRoute();
                if (activeQuest.attempt) navigate("/defis");
              }}
            />
          )}

          {/* Panneau Admin & Debug Télémétrie Unique */}
          {showAdminPanel && (
            <div className="map-admin-panel-overlay">
              <GeolocationDebugConsole
                position={workout.metrics.currentPosition}
                status={workout.metrics.gpsStatus}
                error={workout.metrics.gpsError}
                simulating={workout.metrics.simulating}
                onToggleSimulation={workout.toggleSimulation}
                workoutMetrics={workout.metrics}
                activeQuest={activeQuest}
                onGenerateQuest={handleAdminGenerateQuest}
                onClearQuest={handleAdminClearQuest}
                isGeneratingQuest={isGeneratingAdminQuest}
                onClose={() => setShowAdminPanel(false)}
                defaultExpanded={true}
              />
            </div>
          )}

          <div
            className={
              workoutSegment === "map" ? "sq-workout-overlay" : undefined
            }
          >
            {/* Actions Flottantes Latérales Essentielles */}
            <div
              className={`map-floating-actions ${
                workoutSegment === "map" ? "with-live-hud" : ""
              }`}
            >
              {import.meta.env.DEV && (
                <button
                  type="button"
                  className={`fab-action-btn admin-btn ${showAdminPanel ? "is-active" : ""}`}
                  onClick={() => setShowAdminPanel(!showAdminPanel)}
                  title="Panneau Admin Télémétrie & Simulation"
                  aria-label="Admin panel"
                >
                  <IonIcon icon={buildOutline} />
                </button>
              )}

              <button
                type="button"
                className={`fab-action-btn locate-btn ${isTrackingUser ? "is-active" : ""}`}
                onClick={handleLocateMe}
                title={
                  isTrackingUser
                    ? "Suivi GPS actif"
                    : "Recentrer et suivre ma position"
                }
              >
                <IonIcon icon={locateOutline} />
              </button>
            </div>

            {/* HUD d'enregistrement Live sur Carte */}
            {workoutSegment === "map" && (
              <WorkoutMapHud
                notice={
                  <>
                    {gpsNotice}
                    {!activeQuest && workout.metrics.status === "idle" && (
                      <SportPicker value={sport} onChange={changeSport} />
                    )}
                  </>
                }
                metrics={
                  <>
                    <LivePaceMetric
                      state={workout.metrics.paceState}
                      paceMinPerKm={workout.metrics.paceMinPerKm}
                      speed={speedDisplay}
                    />

                    <div className="live-metric-item">
                      <span className="live-metric-val sq-tabular">
                        <RollingNumber
                          text={
                            workout.metrics.status !== "idle"
                              ? formatLiveKilometers(workout.metrics.distanceKm)
                              : "0,00"
                          }
                          direction="up"
                        />{" "}
                        km
                      </span>
                      <span className="live-metric-lbl">Distance</span>
                    </div>

                    <div className="live-metric-item">
                      <span className="live-metric-val sq-tabular">
                        <RollingNumber
                          text={
                            workout.metrics.status !== "idle"
                              ? formatDuration(workout.metrics.elapsedSeconds)
                              : "00:00"
                          }
                          direction="up"
                        />
                      </span>
                      <span className="live-metric-lbl">Temps</span>
                    </div>
                  </>
                }
                actions={
                  <>
                    {workout.metrics.status === "idle" ? (
                      <button
                        type="button"
                        className="sq-button-primary live-action-btn"
                        onClick={workout.startWorkout}
                        disabled={gpsDenied}
                        style={{ flex: 1 }}
                      >
                        Démarrer
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="sq-button-secondary live-action-btn"
                          onClick={
                            workout.metrics.status === "paused"
                              ? workout.resumeWorkout
                              : () => workout.pauseWorkout()
                          }
                        >
                          {workout.metrics.status === "paused"
                            ? "Reprendre"
                            : "Pause"}
                        </button>
                        <button
                          type="button"
                          className="sq-button-primary live-action-btn"
                          onClick={openFinishDialog}
                        >
                          Terminer
                        </button>
                      </>
                    )}
                  </>
                }
              />
            )}
          </div>

          {/* Notification d'information temporaire */}
          {loadError && (
            <div
              className="mapbox-error-pill"
              onClick={dismissLoadError}
              role="button"
              tabIndex={0}
              style={{
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span>ℹ️ {loadError}</span>
              <span style={{ marginLeft: 8, opacity: 0.7 }}>✕</span>
            </div>
          )}
        </div>

        <IonAlert
          isOpen={workoutFinishedModal}
          backdropDismiss={false}
          onDidDismiss={() => {
            setWorkoutFinishedModal(false);
          }}
          header="Terminer la sortie ?"
          subHeader={`${formatMetricNumber(workout.metrics.distanceKm, { maximumFractionDigits: 2 })} km parcourus • ≈ ${formatProgressPoints(estimatedXp, { signed: true })}`}
          message={`Temps total : ${formatDuration(workout.metrics.elapsedSeconds)} • ${
            speedDisplay
              ? `Vitesse : ${paceToSpeedKmh(workout.metrics.paceMinPerKm)} km/h`
              : `Allure : ${workout.metrics.paceMinPerKm} min/km`
          } • Dénivelé : +${workout.metrics.elevationGainMeters} m.`}
          buttons={[
            {
              // Revenir en arrière ne fait jamais perdre la sortie : elle reprend.
              text: "Annuler",
              role: "cancel",
              handler: () => {
                finishRequestedAtRef.current = null;
                if (resumeOnCancelRef.current) workout.resumeWorkout();
              },
            },
            {
              text: "Supprimer la sortie",
              role: "destructive",
              handler: () => {
                setConfirmDeleteOpen(true);
              },
            },
            {
              text: "Enregistrer l'activité",
              handler: () => {
                void handleSaveWorkout(
                  workout.finishWorkout(
                    finishRequestedAtRef.current ?? undefined,
                  ),
                );
              },
            },
          ]}
        />

        <IonAlert
          isOpen={confirmDeleteOpen}
          backdropDismiss={false}
          onDidDismiss={() => setConfirmDeleteOpen(false)}
          header="Supprimer cette sortie ?"
          message="Elle ne sera pas enregistrée. Cette action est définitive."
          buttons={[
            {
              text: "Garder",
              role: "cancel",
              handler: () => {
                setWorkoutFinishedModal(true);
              },
            },
            {
              text: "Supprimer",
              role: "destructive",
              handler: () => {
                finishRequestedAtRef.current = null;
                setWorkoutSegment("map");
                workout.resetWorkout();
                setGuideRoute(null);
              },
            },
          ]}
        />

        <IonAlert
          isOpen={showConfigNotice}
          onDidDismiss={() => setShowConfigNotice(false)}
          header="Configuration Mapbox"
          subHeader={
            isConfigured ? "Jeton Mapbox détecté" : "Mode autonome (fallback)"
          }
          message={
            isConfigured
              ? "Le rendu vectoriel Mapbox GL JS et le calcul d'itinéraires via l'API Mapbox Directions v5 sont actifs."
              : "Aucun jeton Mapbox n'est défini dans le fichier .env (VITE_MAPBOX_TOKEN). Ajoutez votre clé pour débloquer les styles Mapbox complets."
          }
          buttons={["OK"]}
        />
      </IonContent>
    </>
  );
};

export default MapPage;
