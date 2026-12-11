/**
 * Refus propres à un message, communs à la conversation 1 à 1 (friendMessagesRoutes.ts) et aux
 * discussions de groupe (groupChatRoutes.ts) : répondre, modifier, supprimer. Jamais 403 ni le
 * 404 « Joueur introuvable. » ou « Discussion introuvable. », que l'application traite comme la
 * fermeture de la conversation. Corps `{ error, code }`, au tutoiement.
 */
export interface MessageRefusalReply {
  status: 404 | 409;
  error: string;
  code: 'MESSAGE_NOT_FOUND' | 'EDIT_WINDOW_CLOSED' | 'MESSAGE_DELETED' | 'REPLY_UNAVAILABLE';
}

/** Identifiant inconnu ou hors de la conversation, message d'un autre, ou événement de groupe. */
export const MESSAGE_NOT_FOUND_REPLY: MessageRefusalReply = {
  status: 404,
  error: 'Message introuvable.',
  code: 'MESSAGE_NOT_FOUND',
};

/** Modification plus de 15 minutes après l'envoi. */
export const EDIT_WINDOW_CLOSED_REPLY: MessageRefusalReply = {
  status: 409,
  error: 'Le délai de 15 minutes pour modifier ce message est passé.',
  code: 'EDIT_WINDOW_CLOSED',
};

/** Modification d'un message supprimé. */
export const MESSAGE_DELETED_REPLY: MessageRefusalReply = {
  status: 409,
  error: 'Ce message a été supprimé.',
  code: 'MESSAGE_DELETED',
};

/** Réponse à un message inconnu, supprimé, d'une autre conversation ou que l'auteur ne voit pas. */
export const REPLY_UNAVAILABLE_REPLY: MessageRefusalReply = {
  status: 409,
  error: 'Le message auquel tu réponds n’est plus disponible.',
  code: 'REPLY_UNAVAILABLE',
};
