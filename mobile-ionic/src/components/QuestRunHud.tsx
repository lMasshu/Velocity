import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AuthContext } from "../auth/authContext";
import {
  enqueueQuest,
  saveQuestProgress,
  QUEST_PROOF_REJECTED,
  WORKOUT_OUTBOX_CHANGED,
} from "../services/workoutOutbox";
import { IonAlert, IonIcon } from "@ionic/react";
import {
  flagOutline,
  locationOutline,
  navigateOutline,
  repeatOutline,
  timeOutline,
} from "ionicons/icons";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import mapboxgl from "mapbox-gl";
import type { GeneratedQuest } from "../services/questGenerator";
import { useQuestRun } from "../hooks/useQuestRun";
import {
  apiClient,
  DAILY_QUEST_COMPLETED_EVENT,
  type DailyQuestFix,
} from "../services/apiClient";
import type {
  GeolocationStatus,
  TrackedPosition,
} from "../hooks/useGeolocationTracker";
import {
  getQuestCheckpoints,
  MAX_ACCEPTED_ACCURACY_METERS,
} from "../services/questProgress";
import { haversineMeters } from "../services/geo";
import { createQuestMarkerElement } from "../services/questMarker";
import GeolocationDebugConsole from "./GeolocationDebugConsole";
import AbbreviatedText from "./AbbreviatedText";
import "./QuestRunHud.css";

interface QuestRunHudProps {
  quest: GeneratedQuest;
  map?: mapboxgl.Map | null;
  onFinish: () => void;
  currentPosition?: TrackedPosition | null;
  resumedFixes?: DailyQuestFix[];
  trackingStatus?: GeolocationStatus;
  trackingError?: string | null;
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

import RollingNumber from "./RollingNumber";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { formatProgressPoints } from "../services/progressPoints";

/** Distance restante : « 4,80 km » au-delà du kilomètre, « 350 m » en deçà. */
function formatDistance(meters: number): string {
  if (meters >= 1000) {
    const kilometers = formatMetricNumber(meters / 1000, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${kilometers} km`;
  }

  return `${Math.round(meters)} m`;
}

const QuestRunHud: React.FC<QuestRunHudProps> = ({
  quest,
  map = null,
  onFinish,
  currentPosition,
  resumedFixes,
  trackingStatus,
  trackingError,
  simulating = false,
  showDebugConsole = false,
  debugDefaultExpanded = true,
}) => {
  const playerId = useContext(AuthContext)?.player?.id;
  const [storageError, setStorageError] = useState(false);
  const persistFixes = useCallback(
    (fixes: DailyQuestFix[]) => {
      if (playerId && quest.attempt) {
        void saveQuestProgress(playerId, quest, fixes).catch(() =>
          setStorageError(true),
        );
      }
    },
    [playerId, quest],
  );
  const {
    state,
    position,
    gpsStatus,
    gpsError,
    simulating: isSimulating,
    fixes,
  } = useQuestRun(
    quest,
    currentPosition,
    simulating,
    resumedFixes,
    persistFixes,
  );
  const userMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const previousCheckpoint = useRef(state.checkpointIndex);
  const checkpoints = useMemo(() => getQuestCheckpoints(quest), [quest]);
  const nextCheckpoint = checkpoints[state.checkpointIndex];
  const isReturn =
    quest.type === "loop" && state.checkpointIndex === checkpoints.length - 1;
  const distanceToCheckpoint =
    position && nextCheckpoint
      ? haversineMeters(position.coords, nextCheckpoint)
      : null;
  const displayedDistance =
    quest.type === "distance" ? state.remainingMeters : distanceToCheckpoint;

  useEffect(() => {
    if (
      !map ||
      quest.type !== "loop" ||
      !nextCheckpoint ||
      state.status !== "running"
    )
      return;
    const marker = new mapboxgl.Marker({
      element: createQuestMarkerElement(
        isReturn ? "Retour au départ" : `Étape ${state.checkpointIndex + 1}`,
      ),
    })
      .setLngLat(nextCheckpoint)
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [
    map,
    quest.type,
    nextCheckpoint,
    isReturn,
    state.checkpointIndex,
    state.status,
  ]);

  useEffect(() => {
    if (
      state.status === "running" &&
      state.checkpointIndex > previousCheckpoint.current
    ) {
      void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    }
    previousCheckpoint.current = state.checkpointIndex;
  }, [state.checkpointIndex, state.status]);
  const questDay = quest.attempt?.day;
  const [confirmation, setConfirmation] = useState<
    "idle" | "sending" | "pending" | "confirmed" | "rejected" | "error"
  >("idle");
  const needsConfirmation =
    Boolean(quest.attempt) && state.status === "success";
  const [earnedXp, setEarnedXp] = useState<number>();
  const successConfirmed =
    state.status === "success" &&
    (!needsConfirmation || confirmation === "confirmed");

  useEffect(() => {
    if (!needsConfirmation || confirmation !== "idle") return;
    setConfirmation("sending");
    if (playerId && questDay) {
      void enqueueQuest(playerId, quest.id, questDay, fixes).then(
        () => {
          setConfirmation((previous) =>
            previous === "confirmed" || previous === "rejected"
              ? previous
              : "pending",
          );
        },
        () => setConfirmation("error"),
      );
      return;
    }
    void apiClient.finishDailyQuest(quest.id, fixes, questDay).then(
      () => setConfirmation("confirmed"),
      () => setConfirmation("error"),
    );
  }, [confirmation, fixes, needsConfirmation, playerId, quest.id, questDay]);

  useEffect(() => {
    const confirm = (event: Event): void => {
      const detail = (event as CustomEvent<{ id: string; xpEarned?: number }>)
        .detail;
      if (detail?.id === quest.id) {
        setEarnedXp(detail.xpEarned);
        setConfirmation("confirmed");
      }
    };
    window.addEventListener(DAILY_QUEST_COMPLETED_EVENT, confirm);
    const reject = (event: Event): void => {
      if ((event as CustomEvent<{ id: string }>).detail?.id === quest.id)
        setConfirmation("rejected");
    };
    window.addEventListener(QUEST_PROOF_REJECTED, reject);
    return () => {
      window.removeEventListener(DAILY_QUEST_COMPLETED_EVENT, confirm);
      window.removeEventListener(QUEST_PROOF_REJECTED, reject);
    };
  }, [quest.id]);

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
    const status = trackingStatus ?? gpsStatus;
    const error = trackingError ?? gpsError;
    if (status === "denied") return error ?? "Localisation refusée";
    if (status === "waiting" || !position) return "Recherche du signal GPS…";
    if (error) return error;
    const accuracyLimit =
      quest.type === "distance" ? 25 : MAX_ACCEPTED_ACCURACY_METERS;
    if (position.accuracy === null || position.accuracy > accuracyLimit) {
      return "GPS trop imprécis : la progression attend une meilleure position.";
    }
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
                  <IonIcon
                    icon={
                      quest.type === "loop"
                        ? repeatOutline
                        : quest.type === "poi"
                          ? locationOutline
                          : navigateOutline
                    }
                    aria-hidden="true"
                  />
                </span>
                <span className="quest-hud-badge">Défi en cours</span>
                {!quest.attempt && (
                  <span className="quest-hud-xp">
                    <AbbreviatedText
                      short={formatProgressPoints(quest.xpReward, {
                        form: "short",
                        signed: true,
                      })}
                      long={formatProgressPoints(quest.xpReward, {
                        signed: true,
                      })}
                    />
                  </span>
                )}
              </div>
              <strong className="quest-hud-quest-title">{quest.title}</strong>
            </div>

            <button
              type="button"
              className="quest-hud-close-btn"
              onClick={onFinish}
              disabled={
                needsConfirmation &&
                confirmation !== "confirmed" &&
                confirmation !== "pending" &&
                confirmation !== "rejected"
              }
              title="Fermer le suivi"
              aria-label="Fermer le suivi"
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
                <RollingNumber
                  text={formatTime(state.remainingSeconds)}
                  direction="down"
                />
              </span>
            </div>

            <div className="quest-run-stat">
              <div className="quest-stat-meta">
                <IonIcon icon={flagOutline} />
                {quest.type === "distance" ? (
                  <small>Distance restante</small>
                ) : quest.type === "poi" ? (
                  <small>Destination</small>
                ) : (
                  <small key={state.checkpointIndex} className="sq-change">
                    {isReturn ? "Retour au départ " : "Étape "}
                    {Math.min(
                      state.checkpointIndex + 1,
                      state.totalCheckpoints,
                    )}
                    /{state.totalCheckpoints}
                  </small>
                )}
              </div>
              <span className="quest-run-value">
                {displayedDistance === null
                  ? "--"
                  : formatDistance(displayedDistance)}
              </span>
            </div>
          </div>

          {gpsMessage && <p className="quest-run-message">{gpsMessage}</p>}
          {storageError && (
            <p role="status" className="quest-run-message">
              Progression non sauvegardée sur cet appareil. Garde le suivi
              ouvert.
            </p>
          )}
          {confirmation === "sending" && (
            <p role="status">Validation du défi…</p>
          )}
          {confirmation === "pending" && (
            <p role="status" className="quest-run-message">
              Objectif atteint · en attente de synchronisation.{" "}
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new Event(WORKOUT_OUTBOX_CHANGED))
                }
              >
                Réessayer maintenant
              </button>
            </p>
          )}
          {confirmation === "rejected" && (
            <p role="alert" className="quest-run-message">
              L’API n’a pas validé ce défi. Consulte Défis pour voir si tu peux
              retenter.
            </p>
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
        header={state.status === "success" ? "Défi réussi !" : "Temps écoulé"}
        message={
          state.status === "success"
            ? earnedXp === undefined
              ? `Bravo, tu as terminé « ${quest.title} » à temps.`
              : `Bravo, tu as terminé « ${quest.title} » à temps. ${formatProgressPoints(earnedXp, { signed: true })}.`
            : `Le défi « ${quest.title} » n’a pas été validé. Tu peux retenter depuis Défis.`
        }
        buttons={[{ text: "OK", role: "confirm" }]}
        onDidDismiss={onFinish}
      />
    </>
  );
};

export default QuestRunHud;
