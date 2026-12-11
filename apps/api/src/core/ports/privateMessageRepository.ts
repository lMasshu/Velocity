import type { PublicPlayer } from '../entities/player.js';

/**
 * Message cité au-dessus d'une réponse. Toujours de la même conversation : les deux joueurs le
 * voient (la conversation entière est refusée sinon).
 */
export interface PrivateMessageReply {
  id: string;
  senderId: string;
  /** 160 premiers caractères (`replyPreview`, `LEFT(body, 160)`), `null` s'il est supprimé. */
  text: string | null;
  deleted: boolean;
}

export interface PrivateMessage {
  id: string;
  senderId: string;
  /**
   * Texte, ou `DELETED_MESSAGE_TEXT` une fois supprimé : les APK installées rejettent une page
   * dont un message n'a pas de texte. Le texte d'origine est effacé de la base.
   */
  text: string;
  createdAt: Date;
  /** Dernière modification ; `null` si jamais modifié ou si supprimé. */
  editedAt: Date | null;
  /** Supprimé pour tout le monde. */
  deleted: boolean;
  /**
   * Message cité ; `null` pour un message qui ne répond à rien, une fois supprimé, ou quand le
   * message cité a disparu avec le compte de son auteur (`ON DELETE SET NULL`).
   */
  replyTo: PrivateMessageReply | null;
  /**
   * « Vu » : lu par le destinataire. Renseigné par `list` seulement, sur les messages du
   * joueur qui lit la conversation ; jamais l'heure de lecture. Absent si l'un des deux a
   * coupé le « Vu » (`readReceipts`, #222), et toujours faux pour un message lu pendant
   * que l'un des deux l'avait coupé, même après réactivation.
   */
  seen?: boolean;
}

export interface PrivateConversation {
  peer: Pick<PublicPlayer, 'id' | 'username' | 'avatarUrl' | 'equippedFrame'>;
  lastMessage: PrivateMessage;
  unreadCount: number;
}

export interface InboxEntry {
  conversation: PrivateConversation;
  /** Position interne du dernier message, conservée en chaîne pour le BIGINT. */
  position: string;
}

export interface NewPrivateMessage {
  senderId: string;
  recipientId: string;
  clientMessageId: string;
  text: string;
  /** Message de la conversation auquel il répond ; absent pour un message ordinaire. */
  replyToId?: string;
}

/** Modification d'un de ses messages (`PATCH /api/friends/:id/messages/:messageId`). */
export interface PrivateMessageEdit {
  /** Joueur du jeton, auteur du message. */
  playerId: string;
  peerId: string;
  messageId: string;
  /** Texte normalisé comme à l'envoi. */
  text: string;
  /** Heure de Node de la décision (`decideMessageEdit`), écrite dans `edited_at`. */
  now: Date;
}

/** Suppression pour tout le monde d'un de ses messages (`DELETE …/messages/:messageId`). */
export interface PrivateMessageDeletion {
  /** Joueur du jeton, auteur du message. */
  playerId: string;
  peerId: string;
  messageId: string;
  /** Heure de Node, écrite dans `deleted_at`. */
  now: Date;
}

/**
 * Refus d'une modification ou d'une suppression : `forbidden` sans suivi réciproque,
 * `message-not-found` pour un message inconnu, d'une autre conversation ou de l'autre joueur.
 */
export type PrivateMessageEditRefusal = 'forbidden' | 'message-not-found' | 'message-deleted' | 'edit-window-closed';

export interface IPrivateMessageRepository {
  /**
   * Conversations actives par dernier message décroissant. Celle avec un pair restreint
   * (banni, ou suspendu sans fin ou jusqu'à une date future, voir `activeAccountRestriction`)
   * est masquée avant `limit`, sans rien supprimer. `before` borne les positions
   * indépendamment du message ou de la conversation qui a servi de repère.
   */
  inbox(playerId: string, before: string | undefined, limit: number): Promise<InboxEntry[]>;
  /**
   * Messages reçus non lus et non supprimés des conversations que montre `inbox` (pair
   * restreint exclu). `unreadCount` de la boîte suit la même règle.
   */
  countUnread(playerId: string): Promise<number>;
  /**
   * Marque lus les messages reçus de `peerId` jusqu'à `through` et fige pour chacun les
   * réglages « Vu » des deux joueurs à cet instant (vrai seulement si les deux l'ont actif).
   * `unchanged` quand aucun message n'était à marquer (conversation déjà lue, ou repère sur
   * un message du lecteur) : rien n'est alors signalé, sinon le pair saurait quand le lecteur
   * ouvre la conversation.
   */
  markRead(playerId: string, peerId: string, through: string): Promise<'marked' | 'unchanged' | 'forbidden' | 'not-found'>;

  /** Plus récents en premier, `seen` sur les messages de `playerId`. null si le suivi réciproque est absent. */
  list(
    playerId: string,
    peerId: string,
    before: string | undefined,
    limit: number,
  ): Promise<PrivateMessage[] | null>;

  /**
   * Vérifie le suivi réciproque lors de l'écriture et dédoublonne les réessais : le même
   * identifiant d'envoi renvoie le message déjà enregistré s'il vise le même destinataire avec
   * le même texte et le même message cité (`IS NOT DISTINCT FROM`), sinon `conflict` (message
   * modifié ou supprimé depuis compris). Pour un nouvel envoi avec `replyToId`, la cible doit
   * être un message non supprimé de la conversation : sinon `reply-unavailable`.
   */
  send(message: NewPrivateMessage): Promise<PrivateMessage | 'forbidden' | 'conflict' | 'reply-unavailable'>;

  /**
   * Modifie un de ses messages (`decideMessageEdit` : moins de 15 minutes, non supprimé ; même
   * texte : renvoyé sans `edited_at`). Renvoie le message comme l'envoi, sans `seen`.
   */
  edit(request: PrivateMessageEdit): Promise<PrivateMessage | PrivateMessageEditRefusal>;

  /**
   * Supprime un de ses messages pour tout le monde (`decideMessageDeletion`) : efface `body` et
   * `reply_to_id`, garde `edited_at`. Idempotent : déjà supprimé, `deleted` sans écriture.
   */
  remove(request: PrivateMessageDeletion): Promise<'deleted' | 'forbidden' | 'message-not-found'>;
}
