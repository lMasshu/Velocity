import { useId } from "react";
import type { ActivitySplit } from "../services/activityAnalysis";
import { usesSpeed } from "../services/activityStats";
import { formatClockDuration } from "../services/formatClockDuration";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { formatPaceOrSpeed } from "../services/friendActivityFormat";
import "./ActivitySplits.css";

export interface ActivitySplitsProps {
  /** Passages de l'analyse, dans l'ordre de la sortie. */
  splits: ActivitySplit[];
  activityType: string;
}

/** Longueur d'un passage complet : seul le reste final est plus court. */
const KILOMETER_METERS = 1000;

/** Signe moins typographique (U+2212), plus lisible que le trait d'union. */
const MINUS_SIGN = "−";

function isComplete(split: ActivitySplit): boolean {
  return split.meters >= KILOMETER_METERS;
}

/** Vitesse moyenne du passage, en m/s ; null si elle n'est pas mesurable. */
function splitSpeed(split: ActivitySplit): number | null {
  return split.meters > 0 && split.seconds > 0
    ? split.meters / split.seconds
    : null;
}

function fastestSpeed(splits: ActivitySplit[]): number | null {
  return splits.reduce<number | null>((fastest, split) => {
    const speed = splitSpeed(split);
    return speed !== null && (fastest === null || speed > fastest)
      ? speed
      : fastest;
  }, null);
}

/**
 * Vitesse qui remplit une barre : celle du kilomètre complet le plus rapide. Le reste
 * final, court et sensible au bruit du GPS, ne sert de référence que s'il est seul ;
 * plus rapide, sa barre s'arrête à la largeur pleine.
 */
function referenceSpeed(splits: ActivitySplit[]): number | null {
  return fastestSpeed(splits.filter(isComplete)) ?? fastestSpeed(splits);
}

/** Largeur de la barre, en pourcentage au dixième ; null sans vitesse mesurable. */
function barPercent(
  split: ActivitySplit,
  reference: number | null,
): number | null {
  const speed = splitSpeed(split);
  if (speed === null || reference === null) return null;

  return Math.round(Math.min(1, speed / reference) * 1000) / 10;
}

/**
 * En-tête de ligne : le numéro du kilomètre (« 3 »), ou la longueur du reste final au
 * centième de km. Elle reste entre « 0,01 km » et « 0,99 km » : un reste ne se lit
 * jamais comme nul ni comme un kilomètre complet.
 */
function splitLabel(split: ActivitySplit): string {
  if (isComplete(split)) return String(split.index);

  const hundredths = Math.min(99, Math.max(1, Math.round(split.meters / 10)));
  const kilometers = formatMetricNumber(hundredths / 100, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${kilometers} km`;
}

/** Dénivelé net du passage : « +12 m », « −3 m », « 0 m », ou « – » s'il est inconnu. */
function formatAltitudeDelta(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters)) return "–";

  const rounded = Math.round(meters);
  if (rounded === 0) return "0 m";

  const sign = rounded > 0 ? "+" : MINUS_SIGN;
  return `${sign}${formatMetricNumber(Math.abs(rounded))} m`;
}

interface SplitRowProps {
  split: ActivitySplit;
  activityType: string;
  reference: number | null;
  showElevation: boolean;
}

function SplitRow({
  split,
  activityType,
  reference,
  showElevation,
}: SplitRowProps) {
  const percent = barPercent(split, reference);

  return (
    <tr
      className={`sq-activity-splits-row${split.isFastest ? " is-fastest" : ""}`}
    >
      <th
        scope="row"
        className="sq-activity-splits-cell sq-activity-splits-cell--km"
      >
        {splitLabel(split)}
        {split.isFastest && (
          <span className="sq-visually-hidden"> (le plus rapide)</span>
        )}
      </th>

      <td className="sq-activity-splits-cell sq-activity-splits-cell--pace">
        <span className="sq-activity-splits-pace">
          {formatPaceOrSpeed(activityType, split.meters, split.seconds)}
        </span>
        <span className="sq-activity-splits-bar" aria-hidden="true">
          {percent !== null && (
            <span
              className="sq-activity-splits-bar-fill"
              style={{ width: `${percent}%` }}
            />
          )}
        </span>
      </td>

      {showElevation && (
        <td className="sq-activity-splits-cell sq-activity-splits-cell--elevation">
          {formatAltitudeDelta(split.altitudeDeltaMeters)}
        </td>
      )}

      <td className="sq-activity-splits-cell sq-activity-splits-cell--time">
        {formatClockDuration(split.seconds)}
      </td>
    </tr>
  );
}

/**
 * Passages par kilomètre, comme sur Strava : l'allure (ou la vitesse) avec une barre
 * proportionnelle, le dénivelé net et le temps de chaque kilomètre, puis du reste final.
 */
export default function ActivitySplits({
  splits,
  activityType,
}: ActivitySplitsProps) {
  const headingId = useId();
  if (splits.length === 0) return null;

  const reference = referenceSpeed(splits);
  // Le dénivelé n'a pas de sens dans l'eau, ni sans aucune altitude mesurée.
  const showElevation =
    activityType !== "swim" &&
    splits.some((split) => split.altitudeDeltaMeters !== null);

  return (
    <section
      className="sq-card sq-detail-section sq-activity-splits"
      aria-labelledby={headingId}
    >
      <h2 id={headingId}>Passages par kilomètre</h2>

      <div className="sq-activity-splits-scroll">
        <table className="sq-activity-splits-table" aria-labelledby={headingId}>
          <thead>
            <tr>
              <th
                scope="col"
                className="sq-activity-splits-cell sq-activity-splits-cell--km"
              >
                Km
              </th>
              <th
                scope="col"
                className="sq-activity-splits-cell sq-activity-splits-cell--pace"
              >
                {usesSpeed(activityType) ? "Vitesse" : "Allure"}
              </th>
              {showElevation && (
                <th
                  scope="col"
                  className="sq-activity-splits-cell sq-activity-splits-cell--elevation"
                  aria-label="Dénivelé"
                >
                  <abbr title="Dénivelé">Dén.</abbr>
                </th>
              )}
              <th
                scope="col"
                className="sq-activity-splits-cell sq-activity-splits-cell--time"
              >
                Temps
              </th>
            </tr>
          </thead>

          <tbody>
            {splits.map((split) => (
              <SplitRow
                key={split.index}
                split={split}
                activityType={activityType}
                reference={reference}
                showElevation={showElevation}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
