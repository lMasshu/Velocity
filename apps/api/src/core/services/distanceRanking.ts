/** Ligne à classer : le pseudo départage les égalités dans l'affichage. */
export interface RankedRow {
  player: { username: string };
}

/** Ligne à classer par distance. */
export interface DistanceRow extends RankedRow {
  distanceMeters: number;
}

/**
 * Classement par `value` décroissante, puis par pseudo sans tenir compte de la casse, avec
 * un rang de compétition : à valeur égale, même rang, et le suivant saute les places
 * partagées (1, 1, 3). Ne modifie pas `rows`.
 */
export function rankByValue<Row extends RankedRow>(
  rows: readonly Row[],
  value: (row: Row) => number,
): (Row & { rank: number })[] {
  const sorted = [...rows].sort(
    (a, b) =>
      value(b) - value(a) ||
      a.player.username.toLowerCase().localeCompare(b.player.username.toLowerCase()),
  );
  let rank = 0;
  return sorted.map((row, index) => {
    if (index === 0 || value(row) < value(sorted[index - 1])) rank = index + 1;
    return { ...row, rank };
  });
}

/** Classement par distance, partagé par le classement entre amis et celui des équipes. */
export function rankByDistance<Row extends DistanceRow>(rows: readonly Row[]): (Row & { rank: number })[] {
  return rankByValue(rows, (row) => row.distanceMeters);
}
