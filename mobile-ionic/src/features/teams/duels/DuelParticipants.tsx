import { IonIcon } from "@ionic/react";
import { eyeOffOutline, peopleOutline } from "ionicons/icons";
import { useId } from "react";
import type { DuelDetailDto } from "../../../services/teamsDto";
import TeamPlayerIdentity from "../TeamPlayerIdentity";
import DuelPanelTitle from "./DuelPanelTitle";
import { formatConfirmations } from "./duelFormat";

export interface DuelParticipantsProps {
  duel: DuelDetailDto;
  /** Joueur connecté : « (toi) » après son pseudo, sans lien vers son profil. */
  myId: string | null;
}

/**
 * Les deux équipes côte à côte : à gauche mes participants, avec leur confirmation pendant la
 * préparation ; à droite l'adversaire. Le nombre de confirmés de chaque équipe en tête de colonne. Jamais la liste ni les distances de l'adversaire.
 * Rien tant que le duel n'est pas accepté, ni après un refus ou une annulation.
 */
export default function DuelParticipants({
  duel,
  myId,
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

  return (
    <section className="sq-duel-panel" aria-labelledby={titleId}>
      <DuelPanelTitle id={titleId} icon={peopleOutline} title="Participants" />

      {/* Une colonne par équipe : la mienne à gauche, l'adversaire à droite. */}
      <ul className="sq-duel-sides" role="list" aria-label="Équipes du duel">
        <li className="sq-duel-side">
          <p className="sq-duel-side-head">
            <span className="sq-duel-side-name">{duel.myTeam.name}</span>{" "}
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
            <span className="sq-duel-side-name">{duel.opponent.name}</span>{" "}
            {preparing && (
              <strong className="sq-duel-side-count">
                {formatConfirmations(
                  duel.opponent.confirmedCount,
                  duel.participantCount,
                )}
              </strong>
            )}
          </p>
          <p className="sq-duel-side-hidden">
            <IonIcon icon={eyeOffOutline} aria-hidden="true" />
            <span>
              Seul le total de l’équipe adverse est affiché, jamais ses
              participants ni leurs distances.
            </span>
          </p>
        </li>
      </ul>
    </section>
  );
}
