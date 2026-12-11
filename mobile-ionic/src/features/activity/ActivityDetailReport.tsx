import { useId, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import ActivityBestEfforts from "./ActivityBestEfforts";
import ActivityCharts from "./ActivityCharts";
import ActivityDetailStats from "./ActivityDetailStats";
import ActivitySplits from "./ActivitySplits";
import ActivityStory from "./ActivityStory";
import ActivityTrace from "../../components/ActivityTrace";
import { analyzeSeries } from "./activityAnalysis";
import {
  cursorPosition,
  formatArrivalMoment,
  formatStartMoment,
  hasChartValues,
  seriesEndMeters,
  type FollowerView,
  type OutingFacts,
  type TraceDisplay,
} from "./activityDetailModel";
import type { ActivitySeries } from "../../services/activitySeries";
import { sportLabel } from "../../services/friendActivityFormat";
import type { TracePoint } from "../../services/traceProjection";
import "./ActivityDetailReport.css";

const TRACE_LABEL = "Tracé de la sortie";
const NO_TRACE_TEXT = "Aucun tracé GPS disponible pour cette sortie.";
const TRACK_PRIVACY_PATH = "/parametres/confidentialite";

/** Légende de la carte du propriétaire : ce qu'en voient ses abonnés (#120). */
const FOLLOWER_VIEW_TEXT: Record<FollowerView, string> = {
  "owner-only":
    "Toi seul vois cette carte. Tes abonnés voient les chiffres de la sortie, sans aucune position.",
  "too-short":
    "Tes abonnés ne voient pas la carte d'une sortie de moins de 200 m, quel que soit ton réglage.",
  hidden:
    "Tes abonnés ne voient pas cette carte : hors des zones masquées autour de ton départ et de ton arrivée, il en reste moins de 200 m.",
  partial:
    "Tes abonnés voient le tracé en trait plein. Les pointillés, autour de ton départ et de ton arrivée, leur sont cachés.",
  full: "Tes abonnés voient toute la carte, départ et arrivée compris.",
};

export interface ActivityDetailReportProps {
  facts: OutingFacts;
  /** Série analysée (déjà arrondie) : chiffres, graphiques et curseur de la carte. */
  series: ActivitySeries;
  /** Bloc de la carte ; null pour ne pas l'afficher (carte d'un ami cachée, résumé hors ligne). */
  trace: TraceDisplay | null;
  /** Avant le titre : l'auteur de la sortie, quand elle est à un ami. */
  athlete?: ReactNode;
  /** Bandeaux d'état, sous le titre. */
  notices?: ReactNode;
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

/** Grande carte, ou la raison de son absence ; pour le propriétaire, ce qu'en voient ses abonnés. */
function TraceFigure({
  trace,
  cursor,
  pinned,
}: {
  trace: TraceDisplay;
  cursor: TracePoint | null;
  /** Épinglée au-dessus des graphiques : plus basse, avec son propre cadre. */
  pinned: boolean;
}) {
  if (trace.kind !== "map") {
    return <p className="sq-activity-detail-no-trace">{NO_TRACE_TEXT}</p>;
  }

  // Légende hors de la figure : épinglée avec la carte, elle prendrait la place des courbes.
  return (
    <>
      <figure className="sq-activity-detail-map">
        <ActivityTrace
          variant={pinned ? "pinned" : "hero"}
          className="sq-activity-detail-trace"
          portions={trace.portions}
          sharedPortions={trace.sharedPortions}
          cursor={cursor}
          label={TRACE_LABEL}
        />
      </figure>
      {trace.followerView && (
        <p className="sq-activity-detail-map-caption">
          {FOLLOWER_VIEW_TEXT[trace.followerView]}{" "}
          <Link to={TRACK_PRIVACY_PATH}>Régler la carte de tes sorties</Link>
        </p>
      )}
    </>
  );
}

/**
 * Corps du détail d'une sortie, le même pour le propriétaire et ses amis : titre, carte,
 * statistiques, graphiques, la sortie en chiffres, passages et meilleurs efforts. Le curseur des graphiques se
 * reporte sur la carte.
 */
export default function ActivityDetailReport({
  facts,
  series,
  trace,
  athlete,
  notices,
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
  const mapPinned = trace?.kind === "map" && showsCharts;

  return (
    <div className="sq-activity-detail-report">
      {athlete}
      <OutingHeading facts={facts} />
      {notices}
      {/* Avec des graphiques, la carte reste en haut de l'écran jusqu'à la fin de leur
          section : le point pointé sur les courbes s'y voit sans remonter. */}
      <div
        className={
          mapPinned
            ? "sq-activity-detail-explore sq-activity-detail-explore--pinned"
            : "sq-activity-detail-explore"
        }
      >
        {trace && (
          <TraceFigure trace={trace} cursor={cursor} pinned={mapPinned} />
        )}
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
      </div>

      <ActivityStory facts={facts} />
      <ActivitySplits splits={analysis.splits} activityType={activityType} />
      <ActivityBestEfforts
        efforts={analysis.bestEfforts}
        activityType={activityType}
      />
    </div>
  );
}
