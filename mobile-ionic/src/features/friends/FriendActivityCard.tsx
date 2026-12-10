import { useId } from "react";
import { IonIcon } from "@ionic/react";
import { Link } from "react-router-dom";
import PlayerAvatar from "../../components/PlayerAvatar";
import type { FriendActivityDto } from "../../services/apiClient";
import { usesSpeed } from "../../services/activityStats";
import {
  formatDistanceKm,
  formatDuration,
  formatElevationMeters,
  formatPaceOrSpeed,
  formatStartedAt,
  outingLabel,
  sportIcon,
  sportLabel,
} from "../../services/friendActivityFormat";
import { formatRelativeTime } from "../../services/relativeTime";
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

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="friend-activity-card-stat">
    <dt>{label}</dt>
    <dd className="sq-tabular">{value}</dd>
  </div>
);

/**
 * Sortie d'un ami dans le fil : toute la carte mène à son détail. Pas de vignette du
 * tracé : l'API n'en envoie pas tant que le départ et l'arrivée ne sont pas protégés (#120).
 */
const FriendActivityCard: React.FC<FriendActivityCardProps> = ({
  activity,
  now = new Date(),
}) => {
  const statsId = useId();
  const { player, activityType } = activity;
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
            frame={player.equippedFrame}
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
      </Link>
    </article>
  );
};

export default FriendActivityCard;
