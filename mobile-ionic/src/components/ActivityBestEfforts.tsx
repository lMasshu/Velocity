import { useId } from "react";
import type { ActivityBestEffort } from "../services/activityAnalysis";
import { formatClockDuration } from "../services/formatClockDuration";
import { formatPaceOrSpeed } from "../services/friendActivityFormat";
import "./ActivityBestEfforts.css";

export interface ActivityBestEffortsProps {
  /** Meilleurs efforts de l'analyse, du plus court au plus long. */
  efforts: ActivityBestEffort[];
  activityType: string;
}

/**
 * Meilleurs temps de la sortie sur des distances de référence (400 m, 1 km, 5 km…) :
 * le temps en grand, l'allure de l'effort en dessous. Les lecteurs d'écran entendent
 * une phrase : « 5 km en 22:15, soit 4'27"/km ».
 */
export default function ActivityBestEfforts({
  efforts,
  activityType,
}: ActivityBestEffortsProps) {
  const headingId = useId();
  if (efforts.length === 0) return null;

  return (
    <section
      className="sq-card sq-detail-section sq-best-efforts"
      aria-labelledby={headingId}
    >
      <h2 id={headingId}>Meilleurs efforts</h2>

      {/* Rôle explicite : Safari retire la sémantique de liste d'un ul sans puces. */}
      <ul className="sq-best-efforts-list" role="list">
        {efforts.map((effort) => (
          <li key={effort.meters} className="sq-best-effort">
            <span className="sq-best-effort-label">{effort.label}</span>
            <span className="sq-visually-hidden"> en </span>
            <span className="sq-best-effort-time">
              {formatClockDuration(effort.seconds)}
            </span>
            <span className="sq-visually-hidden">, soit </span>
            <span className="sq-best-effort-pace">
              {formatPaceOrSpeed(activityType, effort.meters, effort.seconds)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
