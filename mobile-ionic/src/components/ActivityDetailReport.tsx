import { useId, useMemo, useState, type ReactNode } from "react";
import ActivityBestEfforts from "./ActivityBestEfforts";
import ActivityCharts from "./ActivityCharts";
import ActivityDetailStats from "./ActivityDetailStats";
import ActivitySplits from "./ActivitySplits";
import ActivityTrace from "./ActivityTrace";
import { analyzeSeries } from "../services/activityAnalysis";
import {
  cursorPosition,
  formatArrivalMoment,
  formatStartMoment,
  hasChartValues,
  mapLegendText,
  seriesEndMeters,
  type OutingFacts,
  type TraceDisplay,
} from "../services/activityDetailModel";
import type { ActivitySeries } from "../services/activitySeries";
import { sportLabel } from "../services/friendActivityFormat";
import type { TracePoint } from "../services/traceProjection";
import "./ActivityDetailReport.css";

const TRACE_LABEL = "Tracé de la sortie";
const NO_TRACE_TEXT = "Aucun tracé GPS disponible pour cette sortie.";
const MASKED_TRACE_TEXT =
  "Tracé masqué pour préserver la confidentialité du départ et de l'arrivée.";

export interface ActivityDetailReportProps {
  facts: OutingFacts;
  /** Série analysée (déjà arrondie) : chiffres, graphiques et curseur de la carte. */
  series: ActivitySeries;
  /** Bloc de la carte ; null pour ne pas l'afficher (résumé hors ligne). */
  trace: TraceDisplay | null;
  /** Avant le titre : l'auteur de la sortie, quand elle est à un ami. */
  athlete?: ReactNode;
  /** Bandeaux d'état, sous le titre. */
  notices?: ReactNode;
  /** En dernier : le réglage de confidentialité du propriétaire. */
  children?: ReactNode;
}

/** Sport, départ en toutes lettres, arrivée et provenance. */
function OutingHeading({ facts }: { facts: OutingFacts }) {
  const { startedAt, endedAt } = facts;

  return (
    <header className="sq-activity-detail-heading">
      <h1>{sportLabel(facts.activityType)}</h1>
      <p className="sq-activity-detail-start">
        <time dateTime={startedAt}>{formatStartMoment(startedAt)}</time>
      </p>
      {/* L'arrivée peut passer à la ligne ; un nom de montre trop long se tronque. */}
      <p className="sq-activity-detail-meta">
        Arrivée{" "}
        <time dateTime={endedAt}>
          {formatArrivalMoment(startedAt, endedAt)}
        </time>
        <span aria-hidden="true">{"\u00a0·"}</span>{" "}
        <span className="sq-activity-detail-source">{facts.source}</span>
      </p>
    </header>
  );
}

/** Grande carte et sa légende, ou la raison de son absence. */
function TraceFigure({
  trace,
  cursor,
}: {
  trace: TraceDisplay;
  cursor: TracePoint | null;
}) {
  if (trace.kind !== "map") {
    return (
      <p className="sq-activity-detail-no-trace">
        {trace.kind === "masked" ? MASKED_TRACE_TEXT : NO_TRACE_TEXT}
      </p>
    );
  }

  const { legend } = trace;
  return (
    <figure className="sq-activity-detail-map">
      <ActivityTrace
        variant="hero"
        className="sq-activity-detail-trace"
        portions={trace.portions}
        cursor={cursor}
        startMarker={trace.endMarkers}
        endMarker={trace.endMarkers}
        label={TRACE_LABEL}
      />
      {legend && (
        <figcaption className="sq-activity-detail-legend">
          {legend.kind === "hidden-for-friends" && (
            <span
              className="sq-activity-detail-legend-dots"
              aria-hidden="true"
            />
          )}
          <span>{mapLegendText(legend)}</span>
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Corps du détail d'une sortie, le même pour le propriétaire et ses amis : titre, carte,
 * statistiques, graphiques, passages et meilleurs efforts. Le curseur des graphiques se
 * reporte sur la carte.
 */
export default function ActivityDetailReport({
  facts,
  series,
  trace,
  athlete,
  notices,
  children,
}: ActivityDetailReportProps) {
  const { activityType } = facts;
  const [cursorMeters, setCursorMeters] = useState<number | null>(null);
  const chartsTitleId = useId();

  const analysis = useMemo(
    () => analyzeSeries(series, activityType),
    [series, activityType],
  );
  const points = useMemo(() => series.flat(), [series]);
  const totalMeters = useMemo(() => seriesEndMeters(series), [series]);
  const cursor = useMemo(
    () => cursorPosition(points, cursorMeters),
    [points, cursorMeters],
  );
  const showsCharts = useMemo(
    () => hasChartValues(analysis.chart, activityType),
    [analysis.chart, activityType],
  );

  return (
    <div className="sq-activity-detail-report">
      {athlete}
      <OutingHeading facts={facts} />
      {notices}
      {trace && <TraceFigure trace={trace} cursor={cursor} />}
      <ActivityDetailStats facts={facts} analysis={analysis} />

      {showsCharts && (
        <section
          className="sq-card sq-detail-section"
          aria-labelledby={chartsTitleId}
        >
          <h2 id={chartsTitleId}>Profil de la sortie</h2>
          <ActivityCharts
            points={analysis.chart}
            activityType={activityType}
            cursorMeters={cursorMeters}
            onCursorChange={setCursorMeters}
            totalMeters={totalMeters}
          />
        </section>
      )}

      <ActivitySplits splits={analysis.splits} activityType={activityType} />
      <ActivityBestEfforts
        efforts={analysis.bestEfforts}
        activityType={activityType}
      />
      {children}
    </div>
  );
}
