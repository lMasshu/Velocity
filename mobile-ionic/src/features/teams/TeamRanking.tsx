import { trophyOutline } from "ionicons/icons";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { apiClient } from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import FriendsSectionHeading from "../../components/FriendsSectionHeading";
import TeamAvatar from "./TeamAvatar";
import TeamProfileLink from "./TeamProfileLink";
import {
  formatDuelRecord,
  formatTeamPoints,
  formatTeamRank,
} from "./teamFormat";
import { useTeamResource } from "./useTeamResource";

export interface TeamRankingProps {
  /** Page Amis affichée, onglet Équipes sélectionné : sinon rien n'est chargé. */
  active: boolean;
  /** Identifiant de mon équipe, mise en avant dans la liste ; `null` sans équipe. */
  myTeamId: string | null;
}

/**
 * Classement général des équipes par points d'équipe gagnés en duel (#199), cumulés depuis
 * la création de l'équipe. Rang partagé à points égaux ; ma place s'affiche même quand mon
 * équipe n'est pas dans les lignes renvoyées.
 */
export default function TeamRanking({ active, myTeamId }: TeamRankingProps) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const load = useCallback(
    (signal: AbortSignal) => apiClient.getTeamRanking(signal),
    [],
  );
  const { resource, reload } = useTeamResource(load, active);
  const error = resource.status === "loading" ? null : resource.error;
  const ranking = resource.status === "ready" ? resource.data : null;
  const myTeamListed =
    ranking?.teams.some((entry) => entry.team.id === myTeamId) ?? false;

  /** Réessai : son bouton disparaît avec l'erreur, le focus reste dans la section. */
  const retry = () => {
    reload();
    sectionRef.current?.focus();
  };

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="sq-team-card sq-team-ranking"
      aria-labelledby={titleId}
    >
      <FriendsSectionHeading
        id={titleId}
        icon={trophyOutline}
        title="Classement des équipes"
        subtitle="Points d’équipe gagnés en duel depuis la création de l’équipe"
      />

      {resource.status === "loading" && (
        <p className="sq-team-status" role="status">
          Chargement du classement des équipes…
        </p>
      )}

      {resource.status === "failed" && (
        <div className="sq-team-error" role="alert">
          <p>Impossible de charger le classement des équipes.</p>
          <button
            type="button"
            className="sq-button-secondary sq-team-button"
            onClick={retry}
          >
            Réessayer
          </button>
        </div>
      )}

      {ranking && (
        <>
          {ranking.me && !myTeamListed && (
            <p className="sq-team-period">
              Ton équipe : {formatTeamRank(ranking.me.rank)},{" "}
              {formatTeamPoints(ranking.me.points)}.
            </p>
          )}

          {ranking.teams.length === 0 ? (
            <p className="sq-team-empty">
              Aucune équipe classée pour le moment.
            </p>
          ) : (
            <ol
              className="sq-team-list"
              role="list"
              aria-label="Classement des équipes"
            >
              {ranking.teams.map((entry) => {
                const isMine = entry.team.id === myTeamId;
                const tied =
                  ranking.teams.filter((other) => other.rank === entry.rank)
                    .length > 1;
                return (
                  <li
                    key={entry.team.id}
                    className={`sq-team-row${isMine ? " is-me" : ""}`}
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
                    <div className="sq-team-player">
                      <TeamAvatar
                        teamId={entry.team.id}
                        username={entry.team.name}
                        avatarUrl={entry.team.avatarUrl}
                        className="sq-team-avatar"
                      />
                      <span className="sq-team-player-text">
                        <span className="sq-team-player-name">
                          <TeamProfileLink
                            teamId={entry.team.id}
                            label={`Voir le profil de l’équipe ${entry.team.name}`}
                          >
                            <FadingName name={entry.team.name} />
                          </TeamProfileLink>
                          {isMine && (
                            <span className="sq-team-me">(ton équipe)</span>
                          )}
                        </span>
                        <span className="sq-team-player-meta">
                          {formatDuelRecord(
                            entry.wins,
                            entry.draws,
                            entry.losses,
                          )}
                        </span>
                      </span>
                    </div>
                    {/* Nombre et unité sur deux lignes, comme la distance du classement
                        hebdomadaire : « 1 234 points d’équipe » sur une ligne écraserait le
                        nom de l'équipe sur un téléphone étroit. */}
                    <span className="sq-team-score">
                      <span className="sq-team-distance">
                        {formatMetricNumber(entry.points)}
                      </span>{" "}
                      <span className="sq-team-outings">
                        {entry.points > 1 ? "points" : "point"}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          <p className="sq-team-hint">
            L’équipe gagnante d’un duel marque plus de points que la perdante,
            qui en gagne selon la distance parcourue. Les sorties simulées ne
            comptent pas.
          </p>

          {error !== null && (
            <div className="sq-team-error" role="alert">
              <p>Impossible d’actualiser le classement des équipes.</p>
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

/**
 * Nom d'équipe sur une ligne : s'il déborde, sa fin s'estompe avant les points au lieu de
 * les chevaucher. Le fondu n'est posé qu'en cas de débordement, sinon il mangerait la fin
 * d'un nom court.
 */
function FadingName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setOverflowing(element.scrollWidth > element.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [name]);

  return (
    <span
      ref={ref}
      className={`sq-team-player-username${overflowing ? " is-overflowing" : ""}`}
    >
      {name}
    </span>
  );
}
