import { Fragment, useMemo } from "react";
import type { ActivityAnalysis } from "../services/activityAnalysis";
import {
  primaryMeasures,
  secondaryMeasures,
  type DetailMeasure,
  type OutingFacts,
} from "../services/activityDetailModel";
import "./ActivityDetailStats.css";

export interface ActivityDetailStatsProps {
  facts: OutingFacts;
  analysis: ActivityAnalysis;
}

/** Rang d'une mesure : la distance d'abord, puis les deux autres grands chiffres. */
type MeasureRank = "lead" | "primary" | "secondary";

function MeasureValue({ measure }: { measure: DetailMeasure }) {
  return (
    <>
      {measure.parts.map((part, index) =>
        part.unit ? (
          <span key={index} className="sq-activity-detail-unit">
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}

/** Un libellé et sa valeur, côte à côte dans le DOM (dt puis dd). */
function MeasureItem({
  measure,
  rank,
}: {
  measure: DetailMeasure;
  rank: MeasureRank;
}) {
  const classes = [
    "sq-activity-detail-metric",
    `sq-activity-detail-metric--${rank}`,
    measure.reward ? "sq-activity-detail-metric--reward" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={classes}>
      <dt>{measure.label}</dt>
      <dd>
        <MeasureValue measure={measure} />
      </dd>
    </div>
  );
}

/**
 * Statistiques de la sortie : trois grands chiffres (distance, allure ou vitesse, temps
 * actif), puis les mesures secondaires, plus discrètes.
 */
export default function ActivityDetailStats({
  facts,
  analysis,
}: ActivityDetailStatsProps) {
  const primary = useMemo(() => primaryMeasures(facts), [facts]);
  const secondary = useMemo(
    () => secondaryMeasures(facts, analysis),
    [facts, analysis],
  );

  return (
    <section
      className="sq-card sq-activity-detail-stats"
      aria-label="Statistiques de la sortie"
    >
      <h2 className="sq-visually-hidden">Statistiques de la sortie</h2>
      <dl className="sq-activity-detail-metrics">
        {primary.map((measure, index) => (
          <MeasureItem
            key={measure.label}
            measure={measure}
            rank={index === 0 ? "lead" : "primary"}
          />
        ))}
        {secondary.map((measure) => (
          <MeasureItem key={measure.label} measure={measure} rank="secondary" />
        ))}
      </dl>
    </section>
  );
}
