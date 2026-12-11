/**
 * Règles communes à la conversation 1 à 1 et aux discussions de groupe pour répondre à un
 * message, le modifier et le supprimer pour tout le monde (contrat : docs/api-reference.md,
 * « Réponses, modifications et suppressions »). Fonctions pures : l'heure de la décision vient
 * toujours de Node (`now`, injectable dans les tests), jamais de `now()` de PostgreSQL.
 */

/** Délai pendant lequel l'auteur peut modifier son message : 15 minutes après son envoi. */
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/**
 * Texte renvoyé à la place d'un message supprimé. Les APK installées rejettent une page de
 * conversation dont un message n'a pas de texte : le champ reste donc une chaîne, jamais le
 * texte d'origine, qui est effacé de la base.
 */
export const DELETED_MESSAGE_TEXT = 'Message supprimé';

/** Extrait du message cité au-dessus d'une réponse, en caractères (`LEFT(body, 160)`). */
export const REPLY_PREVIEW_LENGTH = 160;

/** Ce qu'il faut savoir d'un message pour décider d'une modification ou d'une suppression. */
export interface EditableMessage {
  senderId: string;
  /** Texte actuel, `null` une fois supprimé. */
  body: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

/**
 * Issue d'une demande de modification :
 * - `edit` : enregistrer le nouveau texte et l'heure de modification ;
 * - `unchanged` : même texte que l'actuel, rien à écrire (`edited_at` inchangé), réponse 200 ;
 * - `not-own-message` : message d'un autre joueur (même 404 qu'un message inconnu) ;
 * - `message-deleted` : message déjà supprimé ;
 * - `edit-window-closed` : envoyé il y a 15 minutes ou plus.
 */
export type MessageEditDecision =
  | 'edit'
  | 'unchanged'
  | 'not-own-message'
  | 'message-deleted'
  | 'edit-window-closed';

/** Issue d'une demande de suppression ; `already-deleted` répond 204 comme une suppression. */
export type MessageDeletionDecision = 'delete' | 'already-deleted' | 'not-own-message';

/**
 * Le message peut encore être modifié : moins de 15 minutes depuis son envoi. Une horloge de
 * Node en retard sur celle de la base (date d'envoi dans le futur) laisse la modification ouverte.
 */
export function isWithinEditWindow(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() < MESSAGE_EDIT_WINDOW_MS;
}

/**
 * Décide d'une modification, `text` étant déjà normalisé comme à l'envoi. Ordre des contrôles :
 * auteur, suppression, texte identique, délai. Un texte identique répond 200 même après le
 * délai : un réessai d'une modification déjà enregistrée ne doit pas devenir un refus.
 */
export function decideMessageEdit(
  message: EditableMessage,
  editorId: string,
  text: string,
  now: Date,
): MessageEditDecision {
  if (message.senderId !== editorId) return 'not-own-message';
  if (message.deletedAt !== null || message.body === null) return 'message-deleted';
  if (message.body === text) return 'unchanged';
  if (!isWithinEditWindow(message.createdAt, now)) return 'edit-window-closed';
  return 'edit';
}

/** Décide d'une suppression : seulement son propre message, sans limite de temps, idempotente. */
export function decideMessageDeletion(
  message: Pick<EditableMessage, 'senderId' | 'deletedAt'>,
  playerId: string,
): MessageDeletionDecision {
  if (message.senderId !== playerId) return 'not-own-message';
  return message.deletedAt === null ? 'delete' : 'already-deleted';
}

/**
 * Extrait d'un message cité : ses 160 premiers caractères comptés en points de code, comme
 * `LEFT(body, 160)` de PostgreSQL, sans signe de troncature.
 */
export function replyPreview(body: string): string {
  const characters = Array.from(body);
  return characters.length > REPLY_PREVIEW_LENGTH
    ? characters.slice(0, REPLY_PREVIEW_LENGTH).join('')
    : body;
}
