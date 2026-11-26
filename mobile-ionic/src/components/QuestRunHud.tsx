import { useEffect, useRef, useState } from "react";
import { IonAlert, IonIcon } from "@ionic/react";
import { flagOutline, timeOutline } from "ionicons/icons";
import { Haptics, NotificationType } from "@capacitor/haptics";
import mapboxgl from "mapbox-gl";
import type { GeneratedQuest } from "../services/questGenerator";
import { useQuestRun } from "../hooks/useQuestRun";
import { apiClient } from "../services/apiClient";
import type { TrackedPosition } from "../hooks/useGeolocationTracker";
import GeolocationDebugConsole from "./GeolocationDebugConsole";
import "./QuestRunHud.css";

interface QuestRunHudProps {
  quest: GeneratedQuest;
  map?: mapboxgl.Map | null;
  onFinish: () => void;
  currentPosition?: TrackedPosition | null;
  simulating?: boolean;
  showDebugConsole?: boolean;
  debugDefaultExpanded?: boolean;
}

function formatTime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }

  return `${Math.round(meters)} m`;
}

const QuestRunHud: React.FC<QuestRunHudProps> = ({
  quest,
  map = null,
  onFinish,
  currentPosition,
  simulating = false,
  showDebugConsole = false,
  debugDefaultExpanded = true,
}) => {
  const {
    state,
    position,
    gpsStatus,
    gpsError,
    simulating: isSimulating,
    fixes,
  } = useQuestRun(quest, currentPosition, simulating);
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const [confirmation, setConfirmation] = useState<
    "idle" | "sending" | "confirmed" | "error"
  >("idle");
  const needsConfirmation =
    Boolean(quest.attempt) && state.status === "success";
  const successConfirmed =
    state.status === "success" &&
    (!needsConfirmation || confirmation === "confirmed");

  useEffect(() => {
    if (!needsConfirmation || confirmation !== "idle") return;
    setConfirmation("sending");
    void apiClient.finishDailyQuest(quest.id, fixes).then(
      () => setConfirmation("confirmed"),
      () => setConfirmation("error"),
    );
  }, [confirmation, fixes, needsConfirmation, quest.id]);

  const abandon = async (): Promise<void> => {
    if (quest.attempt && state.status === "running") {
      try {
        await apiClient.finishDailyQuest(quest.id);
      } catch {
        setConfirmation("error");
        return;
      }
    }
    onFinish();
  };

  // Marqueur autonome si map est fourni directement (ex: tests ou mode isolé)
  useEffect(() => {
    return () => {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
    };
  }, [map]);

  useEffect(() => {
    if (!map || !position) return;

    if (!userMarkerRef.current) {
      const element = document.createElement("div");
      element.className = "quest-user-dot";

      userMarkerRef.current = new mapboxgl.Marker({ element })
        .setLngLat(position.coords)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(position.coords);
    }
  }, [map, position]);

  // Retour haptique à la fin de la quête
  useEffect(() => {
    if (
      state.status === "running" ||
      (state.status === "success" && !successConfirmed)
    )
      return;

    const type =
      state.status === "success"
        ? NotificationType.Success
        : NotificationType.Error;

    Haptics.notification({ type }).catch(() => undefined);
  }, [state.status, successConfirmed]);

  const isUrgent = state.remainingSeconds <= 60;

  const gpsMessage = (() => {
    if (isSimulating) return "Marche simulée (Admin)";
    if (gpsStatus === "denied") return gpsError ?? "Localisation refusée";
    if (gpsStatus === "waiting") return "Recherche du signal GPS…";
    if (gpsError) return gpsError;
    if (state.remainingMeters === null) return "En attente d'une position…";

    return null;
  })();

  return (
    <>
      <div className="quest-run-hud-container">
        <div className="quest-run-hud">
          {/* Ligne En-tête Quête Unifiée & Lisible */}
          <div className="quest-hud-top-row">
            <div className="quest-hud-title-col">
              <div className="quest-hud-badge-line">
                <span className="quest-hud-type-icon">
                  {quest.type === "loop"
                    ? "🔄"
                    : quest.type === "poi"
                      ? "📍"
                      : "⚡"}
                </span>
                <span className="quest-hud-badge">Quête active</span>
                {!quest.attempt && (
                  <span className="quest-hud-xp">+{quest.xpReward} XP</span>
                )}
              </div>
              <strong className="quest-hud-quest-title">{quest.title}</strong>
            </div>

            <button
              type="button"
              className="quest-hud-close-btn"
              onClick={() => void abandon()}
              disabled={needsConfirmation && confirmation !== "confirmed"}
              title="Abandonner la quête"
              aria-label="Fermer la quête"
            >
              ✕
            </button>
          </div>

          {/* Ligne Métriques Clés */}
          <div className="quest-hud-metrics-row">
            <div className="quest-run-stat">
              <div className="quest-stat-meta">
                <IonIcon icon={timeOutline} />
                <small>Temps restant</small>
              </div>
              <span
                className={
                  isUrgent ? "quest-run-value urgent" : "quest-run-value"
                }
              >
                {formatTime(state.remainingSeconds)}
              </span>
            </div>

            <div className="quest-run-stat">
              <div className="quest-stat-meta">
                <IonIcon icon={flagOutline} />
                {quest.type === "distance" ? (
                  <small>Distance restante</small>
                ) : (
                  <small>
                    Point{" "}
                    {Math.min(
                      state.checkpointIndex + 1,
                      state.totalCheckpoints,
                    )}
                    /{state.totalCheckpoints}
                  </small>
                )}
              </div>
              <span className="quest-run-value">
                {state.remainingMeters === null
                  ? "--"
                  : formatDistance(state.remainingMeters)}
              </span>
            </div>
          </div>

          {gpsMessage && <p className="quest-run-message">{gpsMessage}</p>}
          {confirmation === "sending" && (
            <p role="status">Validation de la quête…</p>
          )}
          {confirmation === "error" && (
            <p role="alert">
              {needsConfirmation
                ? "Confirmation impossible."
                : "Abandon impossible. Réessayez."}
              {needsConfirmation && (
                <>
                  {" "}
                  <button type="button" onClick={() => setConfirmation("idle")}>
                    Réessayer
                  </button>{" "}
                  <button type="button" onClick={onFinish}>
                    Fermer
                  </button>
                </>
              )}
            </p>
          )}
        </div>

        {showDebugConsole && (
          <GeolocationDebugConsole
            position={position}
            status={gpsStatus}
            error={gpsError}
            simulating={isSimulating}
            defaultExpanded={debugDefaultExpanded}
          />
        )}
      </div>

      <IonAlert
        isOpen={successConfirmed || state.status === "failed"}
        header={
          state.status === "success" ? "Quête réussie !" : "Quête échouée"
        }
        message={
          state.status === "success"
            ? `Bravo, vous avez terminé « ${quest.title} » à temps.`
            : `Le temps est écoulé avant la fin de « ${quest.title} ». Retentez une autre quête !`
        }
        buttons={[{ text: "OK", role: "confirm" }]}
        onDidDismiss={onFinish}
      />
    </>
  );
};

export default QuestRunHud;
