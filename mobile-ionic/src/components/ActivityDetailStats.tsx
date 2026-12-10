import { Fragment, useId, useMemo } from "react";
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
    measure.column ? `sq-activity-detail-metric--${measure.column}` : "",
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
 * Statistiques de la sortie. La distance en tête, avec les points de progression gagnés ;
 * l'allure (ou la vitesse) moyenne et le temps actif en grands chiffres, chacun suivi des
 * mesures qui le complètent (allure maximale ; temps écoulé et en pause). Le relief est
 * regroupé à part.
 */
export default function ActivityDetailStats({
  facts,
  analysis,
}: ActivityDetailStatsProps) {
  const reliefTitleId = useId();
  const primary = useMemo(() => primaryMeasures(facts), [facts]);
  const secondary = useMemo(
    () => secondaryMeasures(facts, analysis),
    [facts, analysis],
  );
  const [lead, ...headline] = primary;
  const reward = secondary.filter((measure) => measure.reward);
  const effort = secondary.filter(
    (measure) => !measure.reward && !measure.relief,
  );
  const relief = secondary.filter((measure) => measure.relief);

  return (
    <section
      className="sq-card sq-activity-detail-stats"
      aria-label="Statistiques de la sortie"
    >
      <h2 className="sq-visually-hidden">Statistiques de la sortie</h2>
      <dl className="sq-activity-detail-metrics">
        <MeasureItem measure={lead} rank="lead" />
        {reward.map((measure) => (
          <MeasureItem key={measure.label} measure={measure} rank="secondary" />
        ))}
        {headline.map((measure) => (
          <MeasureItem key={measure.label} measure={measure} rank="primary" />
        ))}
        {effort.map((measure) => (
          <MeasureItem key={measure.label} measure={measure} rank="secondary" />
        ))}
      </dl>

      {relief.length > 0 && (
        <div className="sq-activity-detail-relief">
          <h3 id={reliefTitleId}>Relief</h3>
          <dl
            className="sq-activity-detail-metrics sq-activity-detail-metrics--relief"
            aria-labelledby={reliefTitleId}
          >
            {relief.map((measure) => (
              <MeasureItem
                key={measure.label}
                measure={measure}
                rank="secondary"
              />
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
