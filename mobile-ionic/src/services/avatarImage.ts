/** Côté de la photo envoyée (assez net pour un cercle de 120 px sur écran haute densité). */
export const AVATAR_SIZE = 256;
/** Fichier d'origine accepté avant réduction (photo d'appareil récent comprise). */
export const AVATAR_SOURCE_MAX_BYTES = 15 * 1024 * 1024;

export class AvatarImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AvatarImageError";
  }
}

export interface CropBox {
  x: number;
  y: number;
  size: number;
}

/** Plus grand carré centré dans l'image : on garde le milieu, comme un recadrage de profil. */
export function centerSquare(width: number, height: number): CropBox {
  const size = Math.min(width, height);
  return {
    x: Math.round((width - size) / 2),
    y: Math.round((height - size) / 2),
    size,
  };
}

/** Refuse tôt ce qui n'est pas une image raisonnable (le serveur revérifie de toute façon). */
export function checkAvatarFile(file: Pick<File, "type" | "size">): void {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new AvatarImageError("Choisis une image (JPEG, PNG ou WebP).");
  }
  if (file.size > AVATAR_SOURCE_MAX_BYTES) {
    throw new AvatarImageError("Image trop lourde (15 Mo maximum).");
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new AvatarImageError("Impossible de lire cette image."));
    };
    image.src = url;
  });
}

/**
 * Recadre la photo au carré (centre), la réduit à 256×256 et la convertit en JPEG :
 * quelques dizaines de Ko à envoyer, quelle que soit la photo d'origine.
 */
export async function prepareAvatar(file: File): Promise<string> {
  checkAvatarFile(file);
  const image = await loadImage(file);
  const crop = centerSquare(image.naturalWidth, image.naturalHeight);
  if (crop.size === 0) throw new AvatarImageError("Image vide.");

  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const context = canvas.getContext("2d");
  if (!context) throw new AvatarImageError("Impossible de préparer l'image.");
  // Fond blanc : une image PNG transparente ne devient pas noire en JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  context.drawImage(
    image,
    crop.x,
    crop.y,
    crop.size,
    crop.size,
    0,
    0,
    AVATAR_SIZE,
    AVATAR_SIZE,
  );
  return canvas.toDataURL("image/jpeg", 0.85);
}
