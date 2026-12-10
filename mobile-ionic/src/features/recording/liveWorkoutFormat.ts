import { formatMetricNumber } from "../../services/formatMetricNumber";

/** Chrono de la sortie en cours : « 05:07 », ou « 1:05:07 » au-delà d'une heure. */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Distance de la sortie en cours, au décamètre et avec la virgule : « 1,25 ». */
export function formatLiveKilometers(distanceKm: number): string {
  return formatMetricNumber(distanceKm, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
