import { useId } from "react";
import { isOpenDuelStatus, type DuelDto } from "../../../services/teamsDto";
import { teamSportLabel } from "../teamFormat";
import TeamProfileLink from "../TeamProfileLink";
import {
  duelCardMoment,
  duelPersonalNote,
  duelResultLabel,
  duelStatusLabel,
  duelStatusTone,
  duelTodo,
  formatDuelFormat,
  formatDuelScores,
  hasDuelScores,
} from "./duelFormat";

export interface DuelListProps {
  /** Duels dans l'ordre de l'API : les ouverts, puis les terminés, du plus récent au plus ancien. */
  duels: DuelDto[];
  now: number;
  /** Mon équipe actuelle : un duel d'une ancienne équipe le précise. */
  currentTeamId: string;
  onOpen: (duel: DuelDto) => void;
  /** Bouton « Voir le duel » de chaque carte, pour y rendre le focus au retour du détail. */
  registerOpenButton: (
    duelId: string,
    button: HTMLButtonElement | null,
  ) => void;
}

interface DuelCardProps {
  duel: DuelDto;
  now: number;
  currentTeamId: string;
  onOpen: (duel: DuelDto) => void;
  registerOpenButton: (
    duelId: string,
    button: HTMLButtonElement | null,
  ) => void;
}

/** Carte d'un duel : adversaire, statut, échéance, totaux et ce que j'ai à faire. */
function DuelCard({
  duel,
  now,
  currentTeamId,
  onOpen,
  registerOpenButton,
}: DuelCardProps) {
  const tone = duelStatusTone(duel.status);
  const scores = hasDuelScores(duel)
    ? formatDuelScores(duel.myTeam.distanceMeters, duel.opponent.distanceMeters)
    : null;
  const result = duelResultLabel(duel);
  const todo = duelTodo(duel);
  const note = duelPersonalNote(duel);
  const formerTeam = duel.myTeam.id !== currentTeamId;

  return (
    <li className={`sq-duel-card is-${tone}`}>
      <div className="sq-duel-card-head">
        <p className="sq-duel-card-title">
          Contre{" "}
          <TeamProfileLink
            teamId={duel.opponent.id}
            label={`Profil de l’équipe ${duel.opponent.name}`}
          >
            {duel.opponent.name}
          </TeamProfileLink>
        </p>
        <span className={`sq-duel-badge is-${tone}`}>
          {duelStatusLabel(duel.status)}
        </span>
      </div>
      <div className="sq-duel-card-meta-group">
        <p className="sq-duel-card-meta">
          {teamSportLabel(duel.sport)} ·{" "}
          {formatDuelFormat(duel.participantCount)}
        </p>
        {formerTeam && (
          <p className="sq-duel-card-meta">
            Avec ton ancienne équipe {duel.myTeam.name}
          </p>
        )}
      </div>
      {(scores || result) && (
        <div className="sq-duel-card-outcome">
          {scores && (
            <p className="sq-duel-card-score">
              <span>
                {duel.myTeam.name} <strong>{scores.mine}</strong>
              </span>
              <span>
                {duel.opponent.name} <strong>{scores.theirs}</strong>
              </span>
            </p>
          )}
          {result && <p className="sq-duel-card-result">{result}</p>}
        </div>
      )}
      <div className="sq-duel-card-foot">
        <p className="sq-duel-card-line">{duelCardMoment(duel, now)}</p>
        {todo && <p className="sq-duel-card-todo">{todo}</p>}
        {note && <p className="sq-duel-card-line">{note}</p>}
        <button
          ref={(button) => registerOpenButton(duel.id, button)}
          type="button"
          className="sq-button-secondary sq-team-button sq-duel-card-open"
          aria-label={`Voir le duel contre ${duel.opponent.name}`}
          onClick={() => onOpen(duel)}
        >
          Voir le duel
        </button>
      </div>
    </li>
  );
}

/** Duels de mon équipe et ceux où je participe : en cours et à venir, puis terminés. */
export default function DuelList({
  duels,
  now,
  currentTeamId,
  onOpen,
  registerOpenButton,
}: DuelListProps) {
  const openTitleId = useId();
  const finishedTitleId = useId();
  const open = duels.filter((duel) => isOpenDuelStatus(duel.status));
  const finished = duels.filter((duel) => !isOpenDuelStatus(duel.status));

  const renderCards = (group: DuelDto[]) =>
    group.map((duel) => (
      <DuelCard
        key={duel.id}
        duel={duel}
        now={now}
        currentTeamId={currentTeamId}
        onOpen={onOpen}
        registerOpenButton={registerOpenButton}
      />
    ));

  return (
    <div className="sq-duel-groups">
      {open.length > 0 && (
        <div className="sq-duel-group">
          <h3 id={openTitleId} className="sq-team-subtitle">
            En cours et à venir
          </h3>
          <ul
            className="sq-duel-list"
            role="list"
            aria-labelledby={openTitleId}
          >
            {renderCards(open)}
          </ul>
        </div>
      )}
      {finished.length > 0 && (
        <div className="sq-duel-group">
          <h3 id={finishedTitleId} className="sq-team-subtitle">
            Terminés
          </h3>
          <ul
            className="sq-duel-list"
            role="list"
            aria-labelledby={finishedTitleId}
          >
            {renderCards(finished)}
          </ul>
        </div>
      )}
    </div>
  );
}
