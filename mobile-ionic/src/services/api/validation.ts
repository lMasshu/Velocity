import { TROPHY_RARITIES, type TrophyRarity } from "./achievements";
import type { MessagePeerDto, PublicPlayerDto } from "./players";

export function isMessagePeer(value: unknown): value is MessagePeerDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "username" in value &&
    typeof value.username === "string" &&
    (!("avatarUrl" in value) ||
      value.avatarUrl === null ||
      typeof value.avatarUrl === "string") &&
    (!("equippedFrame" in value) ||
      value.equippedFrame === null ||
      typeof value.equippedFrame === "string")
  );
}

export function isPublicPlayer(value: unknown): value is PublicPlayerDto {
  return (
    isMessagePeer(value) &&
    "level" in value &&
    typeof value.level === "number" &&
    "experience" in value &&
    typeof value.experience === "number" &&
    "createdAt" in value &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt))
  );
}

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isNonNegativeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function toTrophyRarity(value: unknown): TrophyRarity {
  return TROPHY_RARITIES.find((rarity) => rarity === value) ?? "common";
}

/** Tableau à valider élément par élément (sans le `any[]` d'`Array.isArray`). */
export function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Longitude et latitude dans leurs bornes. */
export function isCoordinate(longitude: unknown, latitude: unknown): boolean {
  return (
    isFiniteNumber(longitude) &&
    isFiniteNumber(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90
  );
}

/** Même identifiant sans tenir compte de la casse : l'API renvoie les UUID en minuscules. */
export function isSameId(received: string, requested: string): boolean {
  return received.toLowerCase() === requested.toLowerCase();
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Champ `key` d'une réponse JSON objet ; `undefined` pour toute autre réponse. */
export function responseField(body: unknown, key: string): unknown {
  return isJsonObject(body) ? body[key] : undefined;
}

/** Valeur validée, sinon une erreur `message` : une réponse illisible n'est jamais transmise. */
export function requireValid<T>(value: T | null, message: string): T {
  if (value === null) throw new Error(message);
  return value;
}
