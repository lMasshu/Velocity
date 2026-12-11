import { useMemo, useState } from "react";
import { useThemeMode } from "../hooks/useThemeMode";
import {
  projectMapPortions,
  projectPortions,
  TRACE_FRAMES,
  type ProjectedPortion,
  type ScreenPoint,
  type TracePoint,
  type TracePortion,
  type TraceVariant,
} from "../services/traceProjection";
import "./ActivityTrace.css";

export interface ActivityTraceProps {
  /** Tracé d'un seul tenant (profil, accueil, défis). */
  coordinates?: TracePoint[];
  /** Portions du tracé, prioritaires sur `coordinates` : une pause en sépare deux. */
  portions?: TracePortion[];
  label: string;
  className?: string;
  /**
   * `hero` : grande carte du détail d'une sortie ; `pinned` : la même, plus basse, épinglée
   * au-dessus des graphiques ; `card` : vignette.
   */
  variant?: TraceVariant;
  /** Position pointée sur les graphiques, projetée avec la même caméra que le tracé. */
  cursor?: TracePoint | null;
  /**
   * Partie du tracé que voient les abonnés, dessinée en trait plein avec la même caméra ;
   * le reste du tracé passe alors en pointillés (aperçu du propriétaire, #120).
   */
  sharedPortions?: TracePortion[];
}

/** Rayons en unités du cadre (640 de large) : environ 8 et 10 px sur une carte de téléphone. */
const MARKER_RADIUS = 8;
const CURSOR_RADIUS = 10;

/** Jeton public Mapbox ; sans lui, le tracé se dessine sur un fond uni. */
function mapboxToken(): string | undefined {
  const token: unknown =
    import.meta.env.VITE_MAPBOX_TOKEN || import.meta.env.MAPBOX_TOKEN;
  return typeof token === "string" && token.startsWith("pk.")
    ? token
    : undefined;
}

const toPolyline = (points: ScreenPoint[]) =>
  points.map(([x, y]) => `${x},${y}`).join(" ");

/**
 * Liserés d'abord, traits ensuite : là où le tracé se croise, le trait reste net.
 * `muted` : partie cachée aux abonnés, en pointillés.
 */
function PortionLines({
  portions,
  muted = false,
}: {
  portions: ProjectedPortion[];
  muted?: boolean;
}) {
  const lines = portions.map((portion) => toPolyline(portion.points));
  const modifier = muted ? " is-muted" : "";
  return (
    <>
      {lines.map((line, index) => (
        <polyline
          key={`liseré-${index}`}
          className={`sq-activity-trace-outline${modifier}`}
          points={line}
        />
      ))}
      {lines.map((line, index) => (
        <polyline
          key={`trait-${index}`}
          className={`sq-activity-trace-line${modifier}`}
          points={line}
        />
      ))}
    </>
  );
}

/** Portions projetées point par point avec la caméra du tracé entier. */
function projectWith(
  project: (point: TracePoint) => ScreenPoint | null,
  portions: TracePortion[],
): ProjectedPortion[] {
  return portions.flatMap(({ points }) => {
    const projected = points.flatMap((point) => {
      const screen = project(point);
      return screen ? [screen] : [];
    });
    return projected.length >= 2 ? [{ points: projected }] : [];
  });
}

/** Tracé réel d'une sortie, dessiné à partir de ses coordonnées GPS. */
const ActivityTrace: React.FC<ActivityTraceProps> = ({
  coordinates,
  portions,
  label,
  className = "",
  variant = "card",
  cursor = null,
  sharedPortions,
}) => {
  const { resolvedMapTheme } = useThemeMode();
  const [failedUrl, setFailedUrl] = useState<string>();
  const frame = TRACE_FRAMES[variant];
  const source = useMemo(
    () => portions ?? [{ points: coordinates ?? [] }],
    [portions, coordinates],
  );

  const token = mapboxToken();
  const map = useMemo(
    () => (token ? projectMapPortions(source, frame) : null),
    [token, source, frame],
  );
  const style = resolvedMapTheme === "dark" ? "dark-v11" : "streets-v12";
  const imageUrl =
    map && token
      ? `https://api.mapbox.com/styles/v1/mapbox/${style}/static/${map.camera}/${frame.width}x${frame.height}@2x?logo=false&access_token=${encodeURIComponent(token)}`
      : undefined;
  const showMap = Boolean(imageUrl && imageUrl !== failedUrl);
  const flat = useMemo(
    () => (showMap ? null : projectPortions(source, frame)),
    [showMap, source, frame],
  );

  const projection = showMap ? map : flat;
  const shared = useMemo(
    () =>
      projection && sharedPortions
        ? projectWith(projection.project, sharedPortions)
        : null,
    [projection, sharedPortions],
  );
  if (!projection) return null;

  const drawn = projection.portions;
  const start = drawn[0].points[0];
  const lastPoints = drawn[drawn.length - 1].points;
  const end = lastPoints[lastPoints.length - 1];
  const cursorPoint = cursor ? projection.project(cursor) : null;
  const classes = [
    "sq-activity-preview",
    variant === "card" ? "" : "sq-activity-preview--hero",
    showMap && resolvedMapTheme === "dark"
      ? "sq-activity-preview--dark-map"
      : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  // Les proportions viennent du cadre, jamais d'une feuille de style : l'image Mapbox,
  // demandée à ses dimensions, s'étirerait sinon sous le tracé (`meet`).
  return (
    <div
      className={classes}
      style={{ aspectRatio: `${frame.width} / ${frame.height}` }}
    >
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
        viewBox={`0 0 ${frame.width} ${frame.height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={label}
      >
        <PortionLines portions={drawn} muted={shared !== null} />
        {shared && <PortionLines portions={shared} />}
        {/* Chez un abonné, les bouts visibles du tracé, hors des zones masquées (#120). */}
        <circle
          className="sq-activity-trace-start"
          cx={start[0]}
          cy={start[1]}
          r={MARKER_RADIUS}
        />
        <circle
          className="sq-activity-trace-end"
          cx={end[0]}
          cy={end[1]}
          r={MARKER_RADIUS}
        />
        {cursorPoint && (
          <circle
            className="sq-activity-trace-cursor"
            cx={cursorPoint[0]}
            cy={cursorPoint[1]}
            r={CURSOR_RADIUS}
          />
        )}
      </svg>
    </div>
  );
};

export default ActivityTrace;
