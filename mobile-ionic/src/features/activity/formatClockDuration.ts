/**
 * Durée au format chronomètre, arrondie à la seconde : « 4:05 », « 1:02:03 ».
 * Sert aux passages et aux meilleurs efforts ; « – » pour une durée négative ou invalide.
 */
export function formatClockDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "–";

  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = String(rounded % 60).padStart(2, "0");

  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}
