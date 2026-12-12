import { IonAlert, IonContent } from "@ionic/react";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import WorkoutMapHud from "../recording/WorkoutMapHud";
import WorkoutStatsScreen from "../recording/WorkoutStatsScreen";
import WorkoutHudMetrics from "../recording/WorkoutHudMetrics";
import WorkoutActionButtons from "../recording/WorkoutActionButtons";
import WorkoutFinishAlerts from "../recording/WorkoutFinishAlerts";
import GpsNotice from "../recording/GpsNotice";
import "mapbox-gl/dist/mapbox-gl.css";
import { PoiResult } from "../../services/mapboxGeocoding";
import QuestRunHud from "../../components/QuestRunHud";
import GeolocationDebugConsole from "../../components/GeolocationDebugConsole";
import SportPicker from "../../components/SportPicker";
import type { SportType } from "../../services/activityStats";
import {
  isRecordableSport,
  readLastSport,
  saveLastSport,
  usesSpeed,
} from "../../services/workoutSport";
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
import type { PaceAlertConfig } from "../../services/paceAlert";
import type { GeneratedQuest } from "../../services/questGenerator";
import { useActiveWorkout } from "../recording/useActiveWorkout";
import { useWorkoutFinish } from "../recording/useWorkoutFinish";
import { AuthContext } from "../../auth/authContext";
import { useRaidRecording } from "../challenges/useRaidRecording";
import RaidRecordingStatus from "../challenges/RaidRecordingStatus";
import { useWorkoutMap } from "./useWorkoutMap";
import { useMapQuest } from "./useMapQuest";
import { MapFloatingActions, MapInfoBanner } from "./MapOverlays";
import "./Map.css";
import { segmentStyle } from "../../components/segmentIndicator";

const MapPage: React.FC = () => {
  // Navigation & Auto-Start depuis l'accueil
  const location = useLocation();
  const navigate = useNavigate();
  // Ionic garde les pages montées : seuls les effets de l'onglet visible travaillent.
  const pageActive = location.pathname === "/enregistrer";
  // Vrai entre la fin d'une sauvegarde et l'arrivée sur le profil (navigation en transition).
  const leavingRecordingRef = useRef(false);

  // Quêtes procédurales & défis (état ici : useActiveWorkout en dépend ; le reste est dans useMapQuest)
  const [activeQuest, setActiveQuest] = useState<GeneratedQuest | null>(null);
  // Parcours de la bibliothèque suivi pendant la sortie (tracé affiché sur la carte).
  const [guideRoute, setGuideRoute] = useState<GuideRoute | null>(null);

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
  const [workoutSegment, setWorkoutSegment] = useState<"map" | "stats">("map");
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const accountPlayer = useContext(AuthContext)?.player;
  const playerId = accountPlayer?.id;
  const { recordingSessionId, recordingSnapshot, status } = workout.metrics;
  // Défis collectifs : copie des points de la sortie, reçus et statut hors ligne.
  const raid = useRaidRecording({
    playerId,
    sport: recordedSport,
    pageActive,
    recordingSessionId,
    recordingSnapshot,
    status,
  });
  const { liveRaids } = raid;
  // L'onglet « Enregistrer » et l'accueil ramènent à une sortie ou quête en cours
  // au lieu du choix du sport.
  const sessionInProgress = status !== "idle" || activeQuest !== null;
  useEffect(() => {
    setWorkoutInProgress(sessionInProgress);
  }, [sessionInProgress]);
  useEffect(() => () => setWorkoutInProgress(false), []);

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
  // Fin de sortie : enregistrement, suppression ou reprise.
  const leaveRecording = useCallback(() => {
    leavingRecordingRef.current = true;
  }, []);
  const clearRecordingScreen = useCallback(() => {
    setWorkoutSegment("map");
    setGuideRoute(null);
  }, []);
  const { openFinishDialog, finishAlerts } = useWorkoutFinish({
    workout,
    sport: recordedSport,
    playerId,
    onLeaving: leaveRecording,
    onCleared: clearRecordingScreen,
  });

  // GPS refusé ou indisponible : le joueur est prévenu au lieu de lancer une course vide.
  const gpsDenied =
    workout.metrics.gpsStatus === "denied" && !workout.metrics.simulating;
  const sportPicker = !activeQuest && status === "idle" && (
    <SportPicker value={sport} onChange={changeSport} />
  );
  const gpsNotice = (
    <GpsNotice
      error={workout.metrics.gpsError}
      denied={gpsDenied}
      simulating={workout.metrics.simulating}
      onRetry={workout.retryGps}
    />
  );
  const actionHandlers = {
    status,
    startDisabled: gpsDenied,
    onStart: workout.startWorkout,
    onPause: workout.pauseWorkout,
    onResume: workout.resumeWorkout,
  };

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
      if (guide?.pieces.some((piece) => piece.length >= 2))
        setGuideRoute(guide);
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
    showRoute(guideRoute.pieces, true);
  }, [guideRoute, showRoute, clearRoute]);
  const dropGuideRoute = useCallback(() => {
    guideShownRef.current = false;
    setGuideRoute(null);
  }, []);

  const {
    resumedFixes,
    isGeneratingAdminQuest,
    handleAdminGenerateQuest,
    handleAdminClearQuest,
    finishQuest,
  } = useMapQuest({
    activeQuest,
    setActiveQuest,
    workout,
    map: { token, mapInstance, showRoute, clearRoute, showQuestDestination },
    dropGuideRoute,
  });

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
            <div
              className="map-workout-segment-bar"
              role="tablist"
              style={segmentStyle(2, workoutSegment === "map" ? 1 : 0)}
            >
              <span className="sq-segment-indicator" aria-hidden="true" />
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
            <RaidRecordingStatus status={status} raid={raid} />
          </div>

          {/* Parcours de la bibliothèque suivi pendant la sortie */}
          {guideRoute && workoutSegment === "map" && (
            <MapInfoBanner
              role="status"
              badge="🧭 Parcours suivi"
              title={guideRoute.title}
              closeTitle="Masquer le parcours"
              closeLabel="Masquer le parcours"
              onClose={() => setGuideRoute(null)}
            />
          )}

          {/* Fiche Point d'Intérêt sélectionné */}
          {selectedPoi && workoutSegment === "map" && (
            <MapInfoBanner
              badge="📍 Point d'intérêt"
              title={selectedPoi.name}
              detail={
                selectedPoi.placeName && <span>{selectedPoi.placeName}</span>
              }
              closeTitle="Fermer"
              onClose={handleClearPoi}
            />
          )}

          {/* Écran Plein Format Statistiques */}
          {workoutSegment === "stats" && (
            <WorkoutStatsScreen
              sport={recordedSport}
              metrics={workout.metrics}
              speedDisplay={speedDisplay}
              estimatedXp={estimatedXp}
              onTogglePaceAlert={workout.togglePaceAlert}
              notice={
                <>
                  {gpsNotice}
                  {sportPicker}
                </>
              }
              actions={
                <WorkoutActionButtons
                  {...actionHandlers}
                  buttonClassName="sq-workout-action-btn"
                  startLabel="Démarrer la course"
                  onFinish={openFinishDialog}
                />
              }
            />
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
              onFinish={finishQuest}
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
            <MapFloatingActions
              withLiveHud={workoutSegment === "map"}
              adminActive={showAdminPanel}
              onToggleAdmin={() => setShowAdminPanel(!showAdminPanel)}
              isTrackingUser={isTrackingUser}
              onLocate={handleLocateMe}
            />

            {/* HUD d'enregistrement Live sur Carte */}
            {workoutSegment === "map" && (
              <WorkoutMapHud
                notice={
                  <>
                    {gpsNotice}
                    {sportPicker}
                  </>
                }
                metrics={
                  <WorkoutHudMetrics
                    metrics={workout.metrics}
                    speedDisplay={speedDisplay}
                  />
                }
                actions={
                  <WorkoutActionButtons
                    {...actionHandlers}
                    buttonClassName="live-action-btn"
                    startLabel="Démarrer"
                    onFinish={openFinishDialog}
                  />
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

        <WorkoutFinishAlerts
          {...finishAlerts}
          metrics={workout.metrics}
          estimatedXp={estimatedXp}
          speedDisplay={speedDisplay}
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
              : "Aucun jeton Mapbox n'est défini dans le fichier .env (VITE_MAPBOX_TOKEN). Ajoute ta clé pour débloquer les styles Mapbox complets."
          }
          buttons={["OK"]}
        />
      </IonContent>
    </>
  );
};

export default MapPage;
