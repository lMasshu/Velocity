import { ApiError } from "../../services/apiClient";

/*
 * Refus des routes des équipes et des duels (#150), rendus affichables. Les messages du
 * contrat sont en français et s'affichent tels quels ; le limiteur de débit (`429`) et
 * Fastify (route inconnue, panne) répondent en anglais : l'écran affiche alors son propre
 * texte. Module séparé de `teamsDto.ts`, que le client importe : il importe `ApiError`.
 */

/** Codes d'erreur du contrat (docs/api-reference.md, « Codes d'erreur »). */
export const TEAM_ERROR_CODES = [
  "NO_TEAM",
  "NOT_CAPTAIN",
  "ALREADY_IN_TEAM",
  "PRIVATE_ACCOUNT",
  "ALREADY_MEMBER",
  "TEAM_FULL",
  "ALREADY_INVITED",
  "TOO_MANY_INVITATIONS",
  "NOT_ENOUGH_MEMBERS",
  "TEAM_DUEL_ALREADY_OPEN",
  "OPPONENT_DUEL_ALREADY_OPEN",
  "DUEL_NOT_PROPOSED",
  "DUEL_NOT_PREPARING",
  "SELECTION_TOO_LARGE",
  "NOT_SELECTED",
  "DUEL_NOT_CANCELLABLE",
] as const;
export type TeamErrorCode = (typeof TEAM_ERROR_CODES)[number];

/** Compte banni ou suspendu : refus commun à toutes les routes, en français. */
const SANCTION_CODES: readonly string[] = [
  "ACCOUNT_BANNED",
  "ACCOUNT_SUSPENDED",
];

/** Messages sans code du contrat : les `404` puis le `400` propre à chaque route. */
const CONTRACT_MESSAGES: ReadonlySet<string> = new Set([
  "Joueur introuvable.",
  "Invitation introuvable.",
  "Équipe introuvable.",
  "Duel introuvable.",
  "Nom d’équipe (3 à 40 caractères) ou sport invalide.",
  "Sport invalide.",
  "Identifiant du joueur invalide.",
  "Identifiant d’invitation invalide.",
  "La recherche doit contenir de 2 à 40 caractères.",
  "Équipe, sport ou nombre de participants invalide.",
  "Identifiant du duel invalide.",
  "Réponse invalide.",
  "Sélection invalide.",
  "Limite invalide.",
]);

/** Texte affiché pour un `429` : le corps du limiteur est en anglais. */
export const TEAM_RATE_LIMIT_MESSAGE =
  "Trop de demandes en peu de temps. Réessaie plus tard.";

/** Code du contrat porté par l'erreur, pour adapter l'écran ; `null` sinon. */
export function teamErrorCode(error: unknown): TeamErrorCode | null {
  if (!(error instanceof ApiError)) return null;

  return TEAM_ERROR_CODES.find((code) => code === error.code) ?? null;
}

/**
 * Message à afficher pour l'échec d'une action d'équipe ou de duel : le refus de l'API
 * quand le contrat le prévoit, un texte propre pour un `429`, sinon `fallback` (réseau,
 * panne, réponse illisible, version de l'API sans ces routes).
 */
export function teamErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status === 429) return TEAM_RATE_LIMIT_MESSAGE;

  const displayable =
    teamErrorCode(error) !== null ||
    (error.code !== undefined && SANCTION_CODES.includes(error.code)) ||
    CONTRACT_MESSAGES.has(error.message);
  return displayable ? error.message : fallback;
}
