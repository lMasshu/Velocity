import { IonIcon } from "@ionic/react";
import { podiumOutline, trophyOutline } from "ionicons/icons";
import { useId } from "react";
import { formatDistanceKm } from "../../../services/friendActivityFormat";
import type { DuelDto } from "../../../services/teamsDto";
import { formatMetricNumber } from "../../../services/formatMetricNumber";
import { teamSportNoun } from "../teamFormat";
import DuelPanelTitle from "./DuelPanelTitle";
import { duelResultLabel, formatDuelScores, hasDuelScores } from "./duelFormat";

export interface DuelScoreboardProps {
  duel: DuelDto;
}

/**
 * Totaux des deux équipes (la mienne d'abord), ma contribution individuelle et, une fois le
 * duel clos, son résultat : le même pour les deux équipes, ou l'égalité. Rien avant le départ.
 */
export default function DuelScoreboard({ duel }: DuelScoreboardProps) {
  const titleId = useId();
  if (!hasDuelScores(duel)) return null;

  const scores = formatDuelScores(
    duel.myTeam.distanceMeters,
    duel.opponent.distanceMeters,
  );
  const result = duelResultLabel(duel);
  const draw = duel.status === "closed" && duel.result.draw;

  return (
    <section
      className="sq-duel-panel sq-duel-scoreboard"
      aria-labelledby={titleId}
    >
      <DuelPanelTitle
        id={titleId}
        icon={podiumOutline}
        title={duel.status === "closed" ? "Résultat" : "Score provisoire"}
      />
      <dl className="sq-duel-scores">
        <div className="sq-duel-score is-mine">
          <dt>
            <span className="sq-duel-score-side">Ton équipe</span>{" "}
            <span className="sq-duel-score-team">{duel.myTeam.name}</span>
          </dt>
          <dd>{scores.mine}</dd>
        </div>
        <div className="sq-duel-score">
          <dt>
            <span className="sq-duel-score-side">Équipe adverse</span>{" "}
            <span className="sq-duel-score-team">{duel.opponent.name}</span>
          </dt>
          <dd>{scores.theirs}</dd>
        </div>
      </dl>
      {result && (
        <p className={`sq-duel-result${draw ? " is-draw" : ""}`}>
          <IonIcon icon={trophyOutline} aria-hidden="true" />
          {result}
        </p>
      )}
      {duel.status === "closed" && duel.result.points && (
        <p className="sq-duel-contribution">
          <span>Points d’équipe gagnés</span>{" "}
          <span>
            <strong>+{formatMetricNumber(duel.result.points.myTeam)}</strong>{" "}
            pour ton équipe ·{" "}
            <strong>+{formatMetricNumber(duel.result.points.opponent)}</strong>{" "}
            pour l’adversaire
          </span>
        </p>
      )}
      {draw && (
        <p className="sq-team-hint">
          Les deux équipes ont parcouru la même distance, au mètre près.
        </p>
      )}
      {duel.me.contributionMeters !== null && (
        <p className="sq-duel-contribution">
          <span>Ta contribution individuelle</span>{" "}
          <strong>{formatDistanceKm(duel.me.contributionMeters)}</strong>
        </p>
      )}
      {duel.status !== "closed" && (
        <p className="sq-team-hint">
          Distance cumulée des sorties de {teamSportNoun(duel.sport)} des
          participants, recalculée à chaque lecture.
        </p>
      )}
    </section>
  );
}
