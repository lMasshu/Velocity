import { avatarPath } from '../entities/player.js';
import type {
  AvatarImage,
  AvatarMime,
  IAvatarRepository,
  StoredAvatar,
} from '../ports/avatarRepository.js';

/** Taille maximale d'une photo (l'appli l'envoie déjà réduite à 256×256, soit quelques dizaines de Ko). */
export const AVATAR_MAX_BYTES = 256 * 1024;

export class InvalidAvatarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAvatarError';
  }
}

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** Reconnaît le format à partir des premiers octets du fichier, sans croire le nom ni l'extension. */
export function detectImageMime(bytes: Buffer): AvatarMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Décode une photo envoyée en data URL (« data:image/jpeg;base64,… ») et vérifie
 * que son contenu réel correspond au format annoncé.
 * @throws InvalidAvatarError si le format, le contenu ou la taille ne conviennent pas
 */
export function decodeAvatar(dataUrl: string): AvatarImage {
  const match = DATA_URL.exec(dataUrl);
  if (!match) {
    throw new InvalidAvatarError('Format non pris en charge : utilisez une image JPEG, PNG ou WebP.');
  }
  const declared = match[1] as AvatarMime;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0) {
    throw new InvalidAvatarError("L'image est vide.");
  }
  if (bytes.length > AVATAR_MAX_BYTES) {
    throw new InvalidAvatarError('Image trop lourde (256 Ko maximum).');
  }
  if (detectImageMime(bytes) !== declared) {
    throw new InvalidAvatarError("Le contenu du fichier ne correspond pas à une image valide.");
  }
  return { bytes, mime: declared };
}

export class AvatarService {
  constructor(private readonly avatars: IAvatarRepository) {}

  /** Remplace la photo du joueur ; renvoie le chemin de la nouvelle photo. */
  async upload(playerId: string, dataUrl: string): Promise<string> {
    const image = decodeAvatar(dataUrl);
    const updatedAt = await this.avatars.save(playerId, image);
    return avatarPath(playerId, updatedAt)!;
  }

  async remove(playerId: string): Promise<void> {
    await this.avatars.remove(playerId);
  }

  async find(playerId: string): Promise<StoredAvatar | null> {
    return this.avatars.find(playerId);
  }
}
