import { useId, useMemo } from "react";
import { IonIcon } from "@ionic/react";
import { Link } from "react-router-dom";
import ActivityTrace from "./ActivityTrace";
import PlayerAvatar from "./PlayerAvatar";
import type { FriendActivityDto } from "../services/apiClient";
import { usesSpeed } from "../services/activityStats";
import {
  formatDistanceKm,
  formatDuration,
  formatElevationMeters,
  formatPaceOrSpeed,
  formatStartedAt,
  outingLabel,
  sportIcon,
  sportLabel,
} from "../services/friendActivityFormat";
import { formatRelativeTime } from "../services/relativeTime";
import type { TracePoint } from "../services/traceProjection";
import "./FriendActivityCard.css";

export interface FriendActivityCardProps {
  activity: FriendActivityDto;
  /** Instant de référence des dates affichées : l'heure courante par défaut. */
  now?: Date;
}

/** Adresse du détail de la sortie, côté ami. */
function detailPath(activity: FriendActivityDto): string {
  const playerId = encodeURIComponent(activity.player.id);
  return `/amis/${playerId}/activites/${encodeURIComponent(activity.id)}`;
}

/** « Sortie de course à pied de Léa, 10,2 km, il y a 2 h » : le nom du lien. */
function accessibleName(activity: FriendActivityDto, now: Date): string {
  const ago = formatRelativeTime(activity.startedAt, now);
  return [
    `${outingLabel(activity.activityType)} de ${activity.player.username}`,
    formatDistanceKm(activity.distanceMeters),
    ago.charAt(0).toLowerCase() + ago.slice(1),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Vrai si la partie trace un trait : au moins deux points distincts. */
function hasDistinctPoints(points: TracePoint[]): boolean {
  const [first] = points;
  return points.some(
    ([longitude, latitude]) => longitude !== first[0] || latitude !== first[1],
  );
}

/**
 * Parties visibles du tracé, déjà masquées par l'API autour du départ et de l'arrivée.
 * Une partie sans deux points distincts ne se dessine pas : l'arrondi de la vignette
 * (5 décimales) peut confondre les points d'une partie très courte.
 */
function drawablePortions(
  trace: FriendActivityDto["trace"],
): { points: TracePoint[] }[] {
  return (trace ?? []).filter(hasDistinctPoints).map((points) => ({ points }));
}

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="friend-activity-card-stat">
    <dt>{label}</dt>
    <dd className="sq-tabular">{value}</dd>
  </div>
);

/** Sortie d'un ami dans le fil : toute la carte mène à son détail. */
const FriendActivityCard: React.FC<FriendActivityCardProps> = ({
  activity,
  now = new Date(),
}) => {
  const statsId = useId();
  const { player, activityType } = activity;
  // Même référence d'un rendu à l'autre : ActivityTrace ne reprojette pas la vignette.
  const portions = useMemo(
    () => drawablePortions(activity.trace),
    [activity.trace],
  );
  // Le dénivelé n'a pas de sens dans l'eau.
  const showElevation = activityType !== "swim";

  return (
    <article className="friend-activity-card">
      <Link
        className="sq-card friend-activity-card-link"
        to={detailPath(activity)}
        aria-label={accessibleName(activity, now)}
        aria-describedby={statsId}
      >
        <header className="friend-activity-card-header">
          <PlayerAvatar
            username={player.username}
            avatarUrl={player.avatarUrl}
            className="friend-activity-card-avatar"
          />
          <div className="friend-activity-card-identity">
            <h3 className="friend-activity-card-username">{player.username}</h3>
            <time
              className="friend-activity-card-date"
              dateTime={activity.startedAt}
            >
              {formatStartedAt(activity.startedAt, now)}
            </time>
          </div>
        </header>

        <p className="friend-activity-card-sport">
          <IonIcon
            icon={sportIcon(activityType)}
            className="friend-activity-card-sport-icon"
            aria-hidden="true"
          />
          <span className="friend-activity-card-sport-label">
            {sportLabel(activityType)}
          </span>
        </p>

        <dl id={statsId} className="friend-activity-card-stats">
          <Stat
            label="Distance"
            value={formatDistanceKm(activity.distanceMeters)}
          />
          <Stat
            label="Durée"
            value={formatDuration(activity.durationSeconds)}
          />
          <Stat
            label={usesSpeed(activityType) ? "Vitesse" : "Allure"}
            value={formatPaceOrSpeed(
              activityType,
              activity.distanceMeters,
              activity.durationSeconds,
            )}
          />
          {showElevation && (
            <Stat
              label="D+"
              value={formatElevationMeters(activity.elevationGainMeters)}
            />
          )}
        </dl>

        {portions.length > 0 ? (
          <ActivityTrace
            portions={portions}
            startMarker={false}
            endMarker={false}
            label={`Tracé de la sortie de ${player.username}`}
          />
        ) : (
          <div
            className="friend-activity-card-no-trace"
            role="img"
            aria-label="Sortie sans tracé GPS"
          >
            <IonIcon icon={sportIcon(activityType)} aria-hidden="true" />
          </div>
        )}
      </Link>
    </article>
  );
};

export default FriendActivityCard;
