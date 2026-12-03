import type { AvatarMime } from '../ports/avatarRepository.js';
import { detectImageMime } from './avatarService.js';

/** Taille maximale d'une illustration de boss de raid (1 Mo). */
export const RAID_BOSS_IMAGE_MAX_BYTES = 1024 * 1024;

export interface RaidBossImage {
  bytes: Buffer;
  mime: AvatarMime;
}

export interface StoredRaidBossImage extends RaidBossImage {
  updatedAt: Date;
}

export class InvalidRaidBossImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidRaidBossImageError';
  }
}

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export function raidBossImagePath(raidId: string, updatedAt: Date | string | null | undefined): string | null {
  if (!updatedAt) return null;
  const ms = updatedAt instanceof Date ? updatedAt.getTime() : Date.parse(updatedAt);
  if (Number.isNaN(ms)) return null;
  return `/api/raids/${raidId}/image?v=${ms}`;
}

export function decodeRaidBossImage(dataUrl: string): RaidBossImage {
  const match = DATA_URL.exec(dataUrl);
  if (!match) {
    throw new InvalidRaidBossImageError('Format non pris en charge : utilisez une image JPEG, PNG ou WebP.');
  }
  const declared = match[1] as AvatarMime;
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0) {
    throw new InvalidRaidBossImageError("L'image est vide.");
  }
  if (bytes.length > RAID_BOSS_IMAGE_MAX_BYTES) {
    throw new InvalidRaidBossImageError('Image trop lourde (1 Mo maximum).');
  }
  if (detectImageMime(bytes) !== declared) {
    throw new InvalidRaidBossImageError("Le contenu du fichier ne correspond pas à une image valide.");
  }
  return { bytes, mime: declared };
}
