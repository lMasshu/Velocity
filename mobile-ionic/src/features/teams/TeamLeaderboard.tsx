import { IonIcon } from "@ionic/react";
import { lockClosedOutline, podiumOutline } from "ionicons/icons";
import { useCallback, useEffect, useId, useRef } from "react";
import { apiClient } from "../../services/apiClient";
import { formatDistanceKm } from "../../services/friendActivityFormat";
import { teamErrorCode, teamErrorMessage } from "./teamErrors";
import type { TeamLeaderboardDto } from "../../services/teamsDto";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import {
  formatOutingCount,
  formatTeamWeek,
  teamSportNoun,
  weeklyMetricLabel,
} from "./teamFormat";
import TeamPlayerIdentity from "./TeamPlayerIdentity";
import { useTeamResource } from "./useTeamResource";

export interface TeamLeaderboardProps {
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Change quand la composition de l'équipe change : le classement est relu. */
  refreshKey: number;
  /** Je ne fais plus partie de l'équipe (`NO_TEAM`) : l'écran la recharge. */
  onTeamChanged: (notice?: string) => void;
}

/** État vide affiché au-dessus du classement, s'il y en a un. */
function emptyMessage(leaderboard: TeamLeaderboardDto): string | null {
  const { entries, unranked, sport } = leaderboard;
  if (entries.length === 0 && unranked.length === 0) {
    return "Aucun membre à classer pour le moment.";
  }
  if (entries.length === 1 && unranked.length === 0) {
    return "Tu es seul dans le classement pour le moment.";
  }
  if (entries.every((entry) => entry.distanceMeters === 0)) {
    return `Aucune sortie de ${teamSportNoun(sport)} comptée cette semaine pour le moment.`;
  }
  return null;
}

/**
 * Classement hebdomadaire de mon équipe : semaine UTC affichée en heure locale, sport de la
 * semaine, rang partagé à distance égale. Un compte privé dont je ne suis pas ami réciproque
 * apparaît sans rang ni distance (« Distance privée »). Une liste classée, distincte du
 * podium du classement entre amis.
 */
export default function TeamLeaderboard({
  active,
  refreshKey,
  onTeamChanged,
}: TeamLeaderboardProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getTeamLeaderboard(signal),
    [],
  );
  const { resource, reload } = useTeamResource(load, active, refreshKey);
  const error = resource.status === "loading" ? null : resource.error;

  // Retiré de l'équipe, ou parti depuis un autre appareil : l'onglet relit mon équipe.
  useEffect(() => {
    if (teamErrorCode(error) === "NO_TEAM") {
      onTeamChanged(
        teamErrorMessage(error, "Tu ne fais plus partie de cette équipe."),
      );
    }
  }, [error, onTeamChanged]);

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans la section. */
  const retry = () => {
    reload();
    sectionRef.current?.focus();
  };

  const leaderboard = resource.status === "ready" ? resource.data : null;
  const empty = leaderboard ? emptyMessage(leaderboard) : null;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-team-card"
      aria-labelledby={titleId}
    >
      <FriendsSectionHeading
        id={titleId}
        icon={podiumOutline}
        title="Classement hebdomadaire"
        subtitle={
          leaderboard
            ? weeklyMetricLabel(leaderboard.sport)
            : "Distance de la semaine, sur le sport de l’équipe"
        }
      />

      {resource.status === "loading" && (
        <p className="sq-team-status" role="status">
          Chargement du classement…
        </p>
      )}

      {resource.status === "failed" && (
        <div className="sq-team-error" role="alert">
          <p>Impossible de charger le classement hebdomadaire.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {leaderboard && (
        <>
          <p className="sq-team-period">
            {formatTeamWeek(leaderboard.week)} (heure locale).
          </p>

          {empty && <p className="sq-team-empty">{empty}</p>}

          {leaderboard.entries.length > 0 && (
            <ol
              className="sq-team-list"
              role="list"
              aria-label="Classement de la semaine"
            >
              {leaderboard.entries.map((entry) => {
                const tied =
                  leaderboard.entries.filter(
                    (other) => other.rank === entry.rank,
                  ).length > 1;
                return (
                  <li
                    key={entry.player.id}
                    className={`sq-team-row${entry.isMe ? " is-me" : ""}`}
                  >
                    <span
                      className={`sq-team-rank${entry.rank === 1 ? " is-first" : ""}`}
                    >
                      <span className="sq-visually-hidden">Rang </span>
                      {entry.rank}
                      {tied && (
                        <span className="sq-visually-hidden"> ex aequo</span>
                      )}
                    </span>
                    <TeamPlayerIdentity
                      player={entry.player}
                      isMe={entry.isMe}
                      meta={entry.role === "captain" ? "Capitaine" : undefined}
                      linked
                    />
                    <span className="sq-team-score">
                      <span className="sq-team-distance">
                        {formatDistanceKm(entry.distanceMeters)}
                      </span>
                      <span className="sq-team-outings">
                        {formatOutingCount(entry.activityCount)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {leaderboard.unranked.length > 0 && (
            <>
              <p className="sq-team-hint">
                Ces comptes privés ne montrent leur distance qu’à leurs amis
                réciproques : ils ne sont pas classés.
              </p>
              <ul
                className="sq-team-list"
                role="list"
                aria-label="Distances privées"
              >
                {leaderboard.unranked.map((member) => (
                  <li key={member.player.id} className="sq-team-row">
                    <TeamPlayerIdentity
                      player={member.player}
                      meta={member.role === "captain" ? "Capitaine" : undefined}
                      linked
                    />
                    <span className="sq-team-private">
                      <IonIcon icon={lockClosedOutline} aria-hidden="true" />
                      Distance privée
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {error !== null && (
            <div className="sq-team-error" role="alert">
              <p>Impossible d’actualiser le classement.</p>
              <button
                type="button"
                className="sq-button-secondary sq-team-button"
                onClick={retry}
              >
                Réessayer
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
