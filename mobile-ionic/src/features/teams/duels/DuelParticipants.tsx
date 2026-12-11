import { IonIcon } from "@ionic/react";
import {
  eyeOffOutline,
  lockClosedOutline,
  peopleOutline,
} from "ionicons/icons";
import { useId, type ReactNode } from "react";
import type { DuelDetailDto } from "../../../services/teamsDto";
import TeamPlayerIdentity from "../TeamPlayerIdentity";
import DuelPanelTitle from "./DuelPanelTitle";
import { formatConfirmations } from "./duelFormat";

export interface DuelParticipantsProps {
  duel: DuelDetailDto;
  /** Joueur connecté : « (toi) » après son pseudo, sans lien vers son profil. */
  myId: string | null;
  /** Actions du joueur sur la sélection, entre le titre et les listes. */
  actions?: ReactNode;
}

/**
 * Les deux équipes côte à côte : à gauche mes participants, à droite ceux de l'adversaire (un
 * compte privé sous un alias), avec leur confirmation pendant la préparation. Le nombre de
 * confirmés de chaque équipe en tête de colonne ; jamais les distances adverses.
 * Rien tant que le duel n'est pas accepté, ni après un refus ou une annulation.
 */
export default function DuelParticipants({
  duel,
  myId,
  actions = null,
}: DuelParticipantsProps) {
  const titleId = useId();
  if (
    duel.status === "proposed" ||
    duel.status === "declined" ||
    duel.status === "cancelled"
  ) {
    return null;
  }

  const preparing = duel.status === "preparing";
  const lineup = duel.lineup;
  const opponents = duel.opponentLineup;

  return (
    <section className="sq-duel-panel" aria-labelledby={titleId}>
      <DuelPanelTitle id={titleId} icon={peopleOutline} title="Participants" />
      {actions}

      {/* Une colonne par équipe : la mienne à gauche, l'adversaire à droite. */}
      <ul className="sq-duel-sides" role="list" aria-label="Équipes du duel">
        <li className="sq-duel-side">
          <p className="sq-duel-side-head">
            <span className="sq-duel-side-name" title={duel.myTeam.name}>
              {duel.myTeam.name}
            </span>{" "}
            {preparing && (
              <strong className="sq-duel-side-count">
                {formatConfirmations(
                  duel.myTeam.confirmedCount,
                  duel.participantCount,
                )}
              </strong>
            )}
          </p>

          {lineup === null && (
            <p className="sq-team-hint">
              Tu ne fais plus partie de l’équipe {duel.myTeam.name} : la liste
              de ses participants n’est plus affichée.
            </p>
          )}

          {lineup !== null && lineup.length === 0 && (
            <p className="sq-team-empty">
              Aucun participant sélectionné pour le moment.
            </p>
          )}

          {lineup !== null && lineup.length > 0 && (
            <ul
              className="sq-team-list"
              role="list"
              aria-label={
                preparing
                  ? "Sélection de ton équipe"
                  : "Participants de ton équipe"
              }
            >
              {lineup.map((entry) => {
                const isMe = entry.player.id === myId;
                return (
                  <li
                    key={entry.player.id}
                    className={`sq-team-row${isMe ? " is-me" : ""}`}
                  >
                    <TeamPlayerIdentity
                      player={entry.player}
                      isMe={isMe}
                      linked
                    />
                    {preparing && (
                      <span
                        className={`sq-duel-lineup-state${entry.confirmed ? " is-confirmed" : ""}`}
                      >
                        {entry.confirmed
                          ? "A confirmé"
                          : "Confirmation attendue"}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {lineup !== null && lineup.length < duel.myTeam.selectedCount && (
            <p className="sq-team-hint">
              Certains participants de ton équipe ne sont pas affichés ici.
            </p>
          )}
        </li>

        <li className="sq-duel-side">
          <p className="sq-duel-side-head">
            <span className="sq-duel-side-name" title={duel.opponent.name}>
              {duel.opponent.name}
            </span>{" "}
            {preparing && (
              <strong className="sq-duel-side-count">
                {formatConfirmations(
                  duel.opponent.confirmedCount,
                  duel.participantCount,
                )}
              </strong>
            )}
          </p>

          {opponents && opponents.length === 0 && (
            <p className="sq-team-empty">
              Aucun participant sélectionné pour le moment.
            </p>
          )}

          {opponents && opponents.length > 0 && (
            <ul
              className="sq-team-list"
              role="list"
              aria-label={`Participants de l’équipe ${duel.opponent.name}`}
            >
              {opponents.map((entry) => (
                <li
                  key={entry.player?.id ?? entry.alias}
                  className="sq-team-row"
                >
                  {entry.player ? (
                    <TeamPlayerIdentity player={entry.player} linked />
                  ) : (
                    <div className="sq-team-player">
                      <span
                        className="sq-team-avatar sq-duel-alias-avatar"
                        aria-hidden="true"
                      >
                        <IonIcon icon={lockClosedOutline} />
                      </span>
                      <span className="sq-team-player-text">
                        <span className="sq-team-player-name">
                          <span className="sq-team-player-username">
                            {entry.alias}
                          </span>
                        </span>
                        <span className="sq-team-player-meta">
                          Compte privé
                        </span>
                      </span>
                    </div>
                  )}
                  {preparing && (
                    <span
                      className={`sq-duel-lineup-state${entry.confirmed ? " is-confirmed" : ""}`}
                    >
                      {entry.confirmed ? "A confirmé" : "Confirmation attendue"}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      </ul>

      <p className="sq-duel-side-hidden">
        <IonIcon icon={eyeOffOutline} aria-hidden="true" />
        <span>Les distances de l’équipe adverse restent masquées.</span>
      </p>
    </section>
  );
}
