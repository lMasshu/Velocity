/** Ligne à classer : une distance et le pseudo qui départage les égalités dans l'affichage. */
export interface DistanceRow {
  player: { username: string };
  distanceMeters: number;
}

/**
 * Classement par distance décroissante, puis par pseudo sans tenir compte de la casse, avec
 * un rang de compétition : à distance égale, même rang, et le suivant saute les places
 * partagées (1, 1, 3). Partagé par le classement entre amis et le classement hebdomadaire
 * des équipes. Ne modifie pas `rows`.
 */
export function rankByDistance<Row extends DistanceRow>(rows: readonly Row[]): (Row & { rank: number })[] {
  const sorted = [...rows].sort(
    (a, b) =>
      b.distanceMeters - a.distanceMeters ||
      a.player.username.toLowerCase().localeCompare(b.player.username.toLowerCase()),
  );
  let rank = 0;
  return sorted.map((row, index) => {
    if (index === 0 || row.distanceMeters < sorted[index - 1].distanceMeters) rank = index + 1;
    return { ...row, rank };
  });
}
