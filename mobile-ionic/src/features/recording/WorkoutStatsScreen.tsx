import type { ReactNode } from "react";
import AbbreviatedText from "../../components/AbbreviatedText";
import RollingNumber from "../../components/RollingNumber";
import type { SportType } from "../../services/activityStats";
import { sportLabel } from "../../services/friendActivityFormat";
import { getLivePaceCaption } from "../../services/livePacePresentation";
import { paceAlertDisplayLabel } from "../../services/paceAlert";
import { formatProgressPoints } from "../../services/progressPoints";
import { paceToSpeedKmh } from "../../services/workoutSport";
import { formatDuration, formatLiveKilometers } from "./liveWorkoutFormat";
import type { ActiveWorkoutMetrics } from "./useActiveWorkout";

/**
 * Écran plein format « Statistiques » de l'onglet Enregistrer : sport, qualité du
 * GPS, alerte d'allure, rythme, compteurs de la sortie et boutons de pilotage.
 * Son style reste dans `Map.css`, avec celui du reste de l'écran.
 */
export default function WorkoutStatsScreen({
  sport,
  metrics,
  speedDisplay,
  estimatedXp,
  onTogglePaceAlert,
  notice,
  actions,
}: {
  sport: SportType;
  metrics: ActiveWorkoutMetrics;
  speedDisplay: boolean;
  estimatedXp: number;
  onTogglePaceAlert: () => void;
  /** Alerte GPS et choix du sport, sous les compteurs. */
  notice: ReactNode;
  actions: ReactNode;
}): React.JSX.Element {
  const { paceAlert, status } = metrics;
  return (
    <div className="sq-workout-stats-screen">
      <div className="sq-workout-stats-header">
        <span className="sq-workout-activity-label">{sportLabel(sport)}</span>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {status === "recording" && (
            <span
              className={`sq-gps-quality-badge quality-${metrics.gpsQuality}`}
              title={
                metrics.currentPosition
                  ? `Précision GPS : ${metrics.currentPosition.accuracy === null ? "inconnue" : `${Math.round(metrics.currentPosition.accuracy)} m`}`
                  : "Recherche du signal GPS..."
              }
            >
              <span className="sq-gps-dot-indicator" />
              {metrics.gpsQuality === "optimal"
                ? "GPS Optimal"
                : metrics.gpsQuality === "weak"
                  ? "GPS Faible"
                  : "Recherche GPS"}
            </span>
          )}
          <span
            className={`sq-workout-status-badge ${
              status === "recording"
                ? "status-recording"
                : status === "paused"
                  ? "status-paused"
                  : "status-idle"
            }`}
          >
            {status === "recording"
              ? "En cours"
              : status === "paused"
                ? "En pause"
                : "Prêt"}
          </span>
        </div>
      </div>

      {paceAlert.config && (
        <div
          className="sq-card sq-pace-alert-live"
          role="status"
          aria-live="polite"
        >
          <div className="sq-pace-alert-live-head">
            <span className="sq-workout-stat-lbl">
              Alerte {speedDisplay ? "vitesse" : "allure"} ·{" "}
              {paceAlert.config.label}
            </span>
            <button
              type="button"
              className="sq-pace-alert-live-toggle"
              onClick={onTogglePaceAlert}
            >
              {paceAlert.enabled ? "Couper" : "Réactiver"}
            </button>
          </div>
          <strong
            className={`sq-pace-alert-live-zone zone-${paceAlert.zone ?? "off"}`}
          >
            {!paceAlert.enabled
              ? "Alerte coupée"
              : paceAlert.zone === null
                ? "En attente du GPS"
                : paceAlertDisplayLabel(paceAlert.zone, speedDisplay)}
          </strong>
          <p className="sq-pace-alert-live-help">
            Trop vite : 2 pulsations à 1 s d'écart, toutes les 3 s. Trop lent :
            1 pulsation longue, toutes les 3 s.
          </p>
        </div>
      )}

      <div className="sq-workout-pace-duo">
        <div className="sq-workout-pace-col">
          <span className="sq-workout-pace-label">
            {speedDisplay ? "Vitesse" : "Rythme réel"}
          </span>
          <div className="sq-workout-pace-value sq-tabular">
            {status === "idle"
              ? speedDisplay
                ? "--"
                : "--:--"
              : speedDisplay
                ? paceToSpeedKmh(metrics.paceMinPerKm)
                : metrics.paceMinPerKm}
          </div>
          <span className="sq-workout-pace-unit">
            {speedDisplay
              ? "km/h • à cet instant"
              : getLivePaceCaption(metrics.paceState)}
          </span>
        </div>
        <div className="sq-workout-pace-col">
          <span className="sq-workout-pace-label">
            {speedDisplay ? "Vitesse moyenne" : "Allure moyenne"}
          </span>
          <div className="sq-workout-pace-value sq-tabular">
            {speedDisplay
              ? paceToSpeedKmh(metrics.averagePaceMinPerKm)
              : metrics.averagePaceMinPerKm}
          </div>
          <span className="sq-workout-pace-unit">
            {speedDisplay ? "km/h" : "min/km"} • depuis le départ
          </span>
        </div>
      </div>

      <div className="sq-workout-stats-grid">
        <div className="sq-card sq-workout-stat-card">
          <span className="sq-workout-stat-val sq-tabular">
            <RollingNumber
              text={
                status !== "idle"
                  ? formatLiveKilometers(metrics.distanceKm)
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
                status !== "idle"
                  ? formatDuration(metrics.elapsedSeconds)
                  : "00:00"
              }
              direction="up"
            />
          </span>
          <span className="sq-workout-stat-lbl">Temps</span>
        </div>
        <div className="sq-card sq-workout-stat-card">
          <span className="sq-workout-stat-val sq-tabular">
            {status !== "idle" ? metrics.elevationGainMeters : 0} m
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
          <span className="sq-workout-stat-lbl">Progression estimée</span>
        </div>
      </div>

      {notice}
      <div className="sq-workout-actions-row">{actions}</div>
    </div>
  );
}
