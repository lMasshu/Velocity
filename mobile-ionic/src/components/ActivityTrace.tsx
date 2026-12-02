import { useState } from "react";
import { useThemeMode } from "../hooks/useThemeMode";
import {
  MAP_TRACE_HEIGHT,
  MAP_TRACE_WIDTH,
  projectMapTrace,
  projectTrace,
  TRACE_HEIGHT,
  TRACE_WIDTH,
  type TracePoint,
} from "../services/traceProjection";
import "./ActivityTrace.css";

export interface ActivityTraceProps {
  coordinates: TracePoint[];
  label: string;
  className?: string;
}

/** Tracé réel d'une sortie, dessiné à partir de ses coordonnées GPS. */
const ActivityTrace: React.FC<ActivityTraceProps> = ({
  coordinates,
  label,
  className = "",
}) => {
  const { resolvedMapTheme } = useThemeMode();
  const [failedUrl, setFailedUrl] = useState<string>();
  const token =
    import.meta.env.VITE_MAPBOX_TOKEN || import.meta.env.MAPBOX_TOKEN;
  const map = token?.startsWith("pk.") ? projectMapTrace(coordinates) : null;
  const style = resolvedMapTheme === "dark" ? "dark-v11" : "streets-v12";
  const imageUrl = map
    ? `https://api.mapbox.com/styles/v1/mapbox/${style}/static/${map.camera}/${MAP_TRACE_WIDTH}x${MAP_TRACE_HEIGHT}@2x?logo=false&access_token=${encodeURIComponent(token)}`
    : undefined;
  const showMap = Boolean(imageUrl && imageUrl !== failedUrl);
  const points = showMap ? map?.points : projectTrace(coordinates);
  if (!points) return null;
  const [start, end] = [points[0], points[points.length - 1]];
  const line = points.map(([x, y]) => `${x},${y}`).join(" ");

  return (
    <div className={`sq-activity-preview ${className}`}>
      {showMap && (
        <img
          key={imageUrl}
          className="sq-activity-preview-map"
          src={imageUrl}
          alt=""
          loading="lazy"
          onError={() => setFailedUrl(imageUrl)}
        />
      )}
      <svg
        className="sq-activity-trace"
        viewBox={`0 0 ${showMap ? MAP_TRACE_WIDTH : TRACE_WIDTH} ${showMap ? MAP_TRACE_HEIGHT : TRACE_HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={label}
      >
        <polyline className="sq-activity-trace-outline" points={line} />
        <polyline className="sq-activity-trace-line" points={line} />
        <circle
          className="sq-activity-trace-start"
          cx={start[0]}
          cy={start[1]}
          r={4}
        />
        <circle
          className="sq-activity-trace-end"
          cx={end[0]}
          cy={end[1]}
          r={4}
        />
      </svg>
    </div>
  );
};

export default ActivityTrace;
