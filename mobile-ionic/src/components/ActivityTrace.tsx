import {
  projectTrace,
  TRACE_HEIGHT,
  TRACE_WIDTH,
  type TracePoint,
} from "../services/traceProjection";
import "./ActivityTrace.css";

export interface ActivityTraceProps {
  coordinates: TracePoint[];
  label: string;
}

/** Tracé réel d'une sortie, dessiné à partir de ses coordonnées GPS. */
const ActivityTrace: React.FC<ActivityTraceProps> = ({
  coordinates,
  label,
}) => {
  const points = projectTrace(coordinates);
  if (!points) return null;
  const [start, end] = [points[0], points[points.length - 1]];

  return (
    <svg
      className="sq-activity-trace"
      viewBox={`0 0 ${TRACE_WIDTH} ${TRACE_HEIGHT}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
    >
      <polyline
        className="sq-activity-trace-line"
        points={points.map(([x, y]) => `${x},${y}`).join(" ")}
      />
      <circle
        className="sq-activity-trace-start"
        cx={start[0]}
        cy={start[1]}
        r={4}
      />
      <circle className="sq-activity-trace-end" cx={end[0]} cy={end[1]} r={4} />
    </svg>
  );
};

export default ActivityTrace;
