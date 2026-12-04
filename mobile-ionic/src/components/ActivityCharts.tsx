import { useMemo, useRef } from "react";
import {
  axisLength,
  buildCharts,
  describeCursor,
  distanceTicks,
  formatCursorDistance,
  PLOT_SIZE,
  readCursor,
  xForMeters,
  type ChartModel,
  type ChartPoint,
  type CursorReading,
} from "../services/chartGeometry";
import "./ActivityCharts.css";

export interface ActivityChartsProps {
  /** Points des graphiques de l'analyse, triés par distance. */
  points: ChartPoint[];
  activityType: string;
  /** Distance pointée, en mètres, partagée avec la carte ; null sans curseur. */
  cursorMeters: number | null;
  onCursorChange: (meters: number | null) => void;
  /**
   * Longueur de l'axe des distances, en mètres : la distance du dernier point de la
   * série. Par défaut, la plus grande distance des points, qui s'arrête un demi-seau
   * avant la fin de la sortie.
   */
  totalMeters?: number;
}

/** Pas du clavier : 1 % de la distance avec les flèches, 10 % avec Page précédente et suivante. */
const ARROW_STEP = 0.01;
const PAGE_STEP = 0.1;

const NO_CURSOR_TEXT = "Aucun point choisi";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Position après une touche, ou undefined si la touche ne déplace pas le curseur. */
function cursorAfterKey(
  key: string,
  current: number,
  totalMeters: number,
): number | undefined {
  const arrow = totalMeters * ARROW_STEP;
  const page = totalMeters * PAGE_STEP;

  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return clamp(current + arrow, 0, totalMeters);
    case "ArrowLeft":
    case "ArrowDown":
      return clamp(current - arrow, 0, totalMeters);
    case "PageUp":
      return clamp(current + page, 0, totalMeters);
    case "PageDown":
      return clamp(current - page, 0, totalMeters);
    case "Home":
      return 0;
    case "End":
      return totalMeters;
    default:
      return undefined;
  }
}

/** Garde le pointeur pendant le glissé, même hors des graphiques (jsdom n'en a pas). */
function capturePointer(event: React.PointerEvent<HTMLElement>) {
  const target = event.currentTarget;
  if (typeof target.setPointerCapture === "function") {
    target.setPointerCapture(event.pointerId);
  }
}

function CursorReadout({
  meters,
  readings,
}: {
  meters: number | null;
  readings: CursorReading[];
}) {
  if (meters === null) {
    return (
      <p className="sq-activity-charts-hint">
        Glisser sur les graphiques pour lire les valeurs
      </p>
    );
  }

  return (
    <dl className="sq-activity-charts-readings">
      <div className="sq-activity-charts-reading">
        <dt>Distance</dt>
        <dd>{formatCursorDistance(meters)}</dd>
      </div>
      {readings.map(({ spec, value }) =>
        value === null ? null : (
          <div key={spec.kind} className="sq-activity-charts-reading">
            <dt>{spec.title}</dt>
            <dd>{spec.formatReading(value)}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

function ChartFigure({
  chart,
  cursorX,
  reading,
}: {
  chart: ChartModel;
  cursorX: number | null;
  reading: CursorReading | undefined;
}) {
  const { spec } = chart;
  const dotY = reading?.y ?? null;

  return (
    <figure className={`sq-activity-chart sq-activity-chart--${spec.kind}`}>
      <figcaption>
        {spec.title}{" "}
        <span className="sq-activity-chart-unit">({spec.unit})</span>
      </figcaption>
      <div className="sq-activity-chart-body">
        <div className="sq-activity-chart-ticks" aria-hidden="true">
          {chart.ticks.map((tick) => (
            <span key={tick.position} style={{ top: `${tick.position}%` }}>
              {tick.label}
            </span>
          ))}
        </div>
        <div className="sq-activity-chart-plot">
          <svg
            viewBox={`0 0 ${PLOT_SIZE} ${PLOT_SIZE}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            {chart.ticks.map((tick) => (
              <line
                key={tick.position}
                className="sq-activity-chart-grid"
                x1={0}
                x2={PLOT_SIZE}
                y1={tick.position}
                y2={tick.position}
              />
            ))}
            {chart.areaPath && (
              <path className="sq-activity-chart-area" d={chart.areaPath} />
            )}
            <path className="sq-activity-chart-line" d={chart.linePath} />
          </svg>
          {cursorX !== null && (
            <span
              className="sq-activity-chart-crosshair"
              style={{ left: `${cursorX}%` }}
            />
          )}
          {cursorX !== null && dotY !== null && (
            <span
              className="sq-activity-chart-dot"
              style={{ left: `${cursorX}%`, top: `${dotY}%` }}
            />
          )}
        </div>
      </div>
    </figure>
  );
}

/**
 * Altitude et allure (ou vitesse) d'une sortie sur un axe des distances commun, avec
 * un curseur partagé : glisser au doigt ou à la souris, ou flèches, Début et Fin.
 */
const ActivityCharts: React.FC<ActivityChartsProps> = ({
  points,
  activityType,
  cursorMeters,
  onCursorChange,
  totalMeters,
}) => {
  const axisMeters = useMemo(
    () => axisLength(points, totalMeters),
    [points, totalMeters],
  );
  const charts = useMemo(
    () => buildCharts(points, activityType, axisMeters),
    [points, activityType, axisMeters],
  );
  const draggingPointer = useRef<number | null>(null);

  if (charts.length === 0) return null;

  const cursor =
    cursorMeters === null || !Number.isFinite(cursorMeters)
      ? null
      : clamp(cursorMeters, 0, axisMeters);
  const readings = cursor === null ? [] : readCursor(charts, points, cursor);
  const cursorX = cursor === null ? null : xForMeters(cursor, axisMeters);

  const moveToPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    const ratio = clamp((event.clientX - box.left) / box.width, 0, 1);
    onCursorChange(ratio * axisMeters);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    draggingPointer.current = event.pointerId;
    capturePointer(event);
    moveToPointer(event);
  };

  // La souris lit au survol ; le doigt seulement pendant qu'il glisse.
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (
      draggingPointer.current === event.pointerId ||
      event.pointerType !== "touch"
    ) {
      moveToPointer(event);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingPointer.current === event.pointerId) {
      draggingPointer.current = null;
    }
  };

  // Le navigateur reprend le geste pour faire défiler la page : le curseur s'efface.
  const handlePointerCancel = () => {
    draggingPointer.current = null;
    onCursorChange(null);
  };

  // Au doigt, la lecture reste affichée après le glissé ; la souris l'efface en sortant.
  const handlePointerLeave = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch" && draggingPointer.current === null) {
      onCursorChange(null);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      if (cursor === null) return;
      event.preventDefault();
      onCursorChange(null);
      return;
    }

    const next = cursorAfterKey(event.key, cursor ?? 0, axisMeters);
    if (next === undefined) return;
    event.preventDefault();
    onCursorChange(next);
  };

  return (
    <div className="sq-activity-charts">
      <div className="sq-activity-charts-readout" aria-hidden="true">
        <CursorReadout meters={cursor} readings={readings} />
      </div>

      <div className="sq-activity-charts-plots">
        {charts.map((chart, index) => (
          <ChartFigure
            key={chart.spec.kind}
            chart={chart}
            cursorX={cursorX}
            reading={readings[index]}
          />
        ))}
        <div
          className="sq-activity-charts-scrubber"
          role="slider"
          tabIndex={0}
          aria-label="Position sur la sortie"
          aria-valuemin={0}
          aria-valuemax={Math.round(axisMeters)}
          aria-valuenow={Math.round(cursor ?? 0)}
          aria-valuetext={
            cursor === null ? NO_CURSOR_TEXT : describeCursor(cursor, readings)
          }
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={handlePointerLeave}
        />
      </div>

      <div className="sq-activity-charts-axis" aria-hidden="true">
        {distanceTicks(axisMeters).map((tick) => (
          <span key={tick.position} style={{ left: `${tick.position}%` }}>
            {tick.label}
          </span>
        ))}
      </div>
    </div>
  );
};

export default ActivityCharts;
