/**
 * Les GPS Android donnent l'altitude au-dessus de l'ellipsoïde WGS84, alors que
 * Strava, les cartes et les panneaux donnent l'altitude au-dessus du niveau de la mer.
 * L'écart (hauteur du géoïde) vaut de -106 à +82 m selon le lieu, environ +45 m en France.
 *
 * Grille EGM96 tous les 2° (en mètres, entiers signés sur un octet), du pôle Nord au
 * pôle Sud puis de 0° à 358° de longitude, tirée de egm96-universal (MIT).
 * Erreur après interpolation : 0,5 m en moyenne, environ 1 m en France,
 * jusqu'à 15 m dans les grandes chaînes de montagnes.
 */
const STEP_DEGREES = 2;
const ROWS = 180 / STEP_DEGREES + 1;
const COLUMNS = 360 / STEP_DEGREES;

let grid: Int8Array | null = null;
let loading: Promise<void> | null = null;

/** Charge la grille (chunk séparé). Sans elle, aucune altitude n'est convertie. */
export function loadGeoid(): Promise<void> {
  loading ??= import("./geoidGrid").then(({ GRID_BASE64 }) => {
    const bytes = atob(GRID_BASE64);
    const values = new Int8Array(bytes.length);
    for (let index = 0; index < bytes.length; index++)
      values[index] = (bytes.charCodeAt(index) << 24) >> 24;
    grid = values;
  });
  return loading;
}

/**
 * Hauteur du géoïde EGM96 au-dessus de l'ellipsoïde WGS84, en mètres,
 * ou null tant que `loadGeoid` n'a pas fini.
 */
export function geoidHeightMeters(
  latitude: number,
  longitude: number,
): number | null {
  const values = grid;
  if (!values) return null;
  const y = (90 - Math.min(90, Math.max(-90, latitude))) / STEP_DEGREES;
  const x = (((longitude % 360) + 360) % 360) / STEP_DEGREES;
  const row = Math.min(Math.floor(y), ROWS - 2);
  const column = Math.floor(x) % COLUMNS;
  const nextColumn = (column + 1) % COLUMNS;
  const fy = y - row;
  const fx = x - Math.floor(x);
  const at = (r: number, c: number) => values[r * COLUMNS + c];
  return (
    at(row, column) * (1 - fx) * (1 - fy) +
    at(row, nextColumn) * fx * (1 - fy) +
    at(row + 1, column) * (1 - fx) * fy +
    at(row + 1, nextColumn) * fx * fy
  );
}

/** Altitude au-dessus du niveau de la mer à partir d'une altitude ellipsoïdale (null si la grille n'est pas chargée). */
export function ellipsoidToSeaLevelMeters(
  latitude: number,
  longitude: number,
  ellipsoidAltitude: number,
): number | null {
  const geoid = geoidHeightMeters(latitude, longitude);
  return geoid === null ? null : ellipsoidAltitude - geoid;
}
