// Cap du haut de l'écran, en degrés depuis le nord dans le sens horaire,
// calculé à partir d'une orientation absolue W3C (alpha, beta, gamma).

export type DeviceAngles = { alpha: number; beta: number; gamma: number };

const RADIANS = Math.PI / 180;
// Longueur horizontale en dessous de laquelle la direction n'a plus de sens :
// le haut de l'écran et le dos du téléphone sont tous deux presque verticaux.
const MIN_HORIZONTAL_LENGTH = 0.2;

export const normalizeHeading = (degrees: number): number =>
  ((degrees % 360) + 360) % 360;

// Écart signé le plus court, dans ]-180, 180] : de 350° à 10°, +20° et non -340°.
export const shortestAngleDelta = (from: number, to: number): number => {
  const delta = normalizeHeading(to - from);
  return delta > 180 ? delta - 360 : delta;
};

// `screenAngle` vaut `screen.orientation.angle` : en paysage, c'est le haut de
// l'écran qui compte, pas le bord supérieur de l'appareil.
export const screenTopHeading = (
  { alpha, beta, gamma }: DeviceAngles,
  screenAngle = 0,
): number | null => {
  const sa = Math.sin(alpha * RADIANS);
  const ca = Math.cos(alpha * RADIANS);
  const sb = Math.sin(beta * RADIANS);
  const cb = Math.cos(beta * RADIANS);
  const sg = Math.sin(gamma * RADIANS);
  const cg = Math.cos(gamma * RADIANS);
  const st = Math.sin(screenAngle * RADIANS);
  const ct = Math.cos(screenAngle * RADIANS);

  // Rotation R = Rz(alpha)·Rx(beta)·Ry(gamma) de l'appareil vers la Terre
  // (x à l'est, y au nord, z vers le ciel), appliquée au haut de l'écran.
  const upEast = (ca * cg - sa * sb * sg) * st - sa * cb * ct;
  const upNorth = (sa * cg + ca * sb * sg) * st + ca * cb * ct;
  const upSky = -cb * sg * st + sb * ct;
  // Dos du téléphone, là où vise l'appareil photo.
  const backEast = -(ca * sg + sa * sb * cg);
  const backNorth = ca * sb * cg - sa * sg;

  // Redressé, le haut de l'écran pointe vers le ciel et c'est le dos qui
  // indique la direction regardée. Le mélange passe sans saut d'une pose à l'autre.
  const east = upEast + upSky * backEast;
  const north = upNorth + upSky * backNorth;
  if (Math.hypot(east, north) < MIN_HORIZONTAL_LENGTH) return null;
  return normalizeHeading(Math.atan2(east, north) / RADIANS);
};

// Rapproche le cap affiché de la mesure par le plus court chemin, avec une
// constante de temps indépendante de la fréquence des relevés.
export const easeHeading = (
  current: number,
  target: number,
  elapsedMs: number,
  timeConstantMs: number,
): number => {
  const factor = 1 - Math.exp(-Math.max(0, elapsedMs) / timeConstantMs);
  return normalizeHeading(
    current + shortestAngleDelta(current, target) * factor,
  );
};
