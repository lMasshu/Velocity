import type {
  GroupChatMembership,
  GroupChatMessage,
  GroupChatMessageType,
  GroupChatPlayer,
  GroupChatReply,
  StoredGroupChatMessage,
} from '../entities/groupChat.js';
import { DELETED_MESSAGE_TEXT, replyPreview } from './messageEditing.js';

/**
 * Règles pures des discussions de groupe : bornes, normalisation des textes, aperçu, forme des
 * messages, visibilité par lecteur, historique, non-lus et réessais de création. Le dépôt en
 * mémoire les applique telles quelles ; le dépôt PostgreSQL les recopie en SQL (garanties dans
 * `ports/groupChatRepository.ts`). Contrat HTTP : docs/api-reference.md, « Discussions de groupe ».
 */

/** Membres au plus, créateur compris. Tous comptent, joueurs masqués et comptes sanctionnés aussi. */
export const GROUP_CHAT_MAX_MEMBERS = 25;
/** Amis choisis à la création, sans le créateur : de 2 à 24, soit 3 à 25 membres avec lui. */
export const GROUP_CHAT_MIN_INITIAL_FRIENDS = 2;
export const GROUP_CHAT_MAX_INITIAL_FRIENDS = GROUP_CHAT_MAX_MEMBERS - 1;
/** Joueurs ajoutés en une requête : de 1 à 24. */
export const GROUP_CHAT_MIN_ADDITIONS = 1;
export const GROUP_CHAT_MAX_ADDITIONS = GROUP_CHAT_MAX_MEMBERS - 1;
/** Groupes au plus par joueur : la liste de ses groupes tient toujours en une réponse. */
export const GROUP_CHAT_MAX_GROUPS_PER_PLAYER = 100;
/** Nom après `trim`, en caractères (points de code), comme `char_length` de PostgreSQL. */
export const GROUP_CHAT_NAME_MIN_LENGTH = 1;
export const GROUP_CHAT_NAME_MAX_LENGTH = 60;
/** Texte d'un message après `trim`, en caractères. */
export const GROUP_CHAT_MESSAGE_MIN_LENGTH = 1;
export const GROUP_CHAT_MESSAGE_MAX_LENGTH = 2000;
/** Aperçu du dernier message dans la liste des groupes, en caractères. */
export const GROUP_CHAT_PREVIEW_LENGTH = 160;
/** Autres membres montrés dans la liste des groupes, en plus du lecteur. */
export const GROUP_CHAT_PREVIEW_MEMBERS = 3;
/** Page de messages : 1 à 50, 30 par défaut. */
export const GROUP_CHAT_PAGE_MIN_LIMIT = 1;
export const GROUP_CHAT_PAGE_MAX_LIMIT = 50;
export const GROUP_CHAT_PAGE_DEFAULT_LIMIT = 30;

/** Caractères de contrôle (catégorie Unicode Cc) : NUL, tabulation, retour chariot, DEL… */
const CONTROL_CHARACTER = /\p{Cc}/u;
/** Les mêmes, sauf le saut de ligne, seul permis dans un message. */
const CONTROL_CHARACTER_EXCEPT_NEWLINE = /(?!\n)\p{Cc}/u;
/** Demi-paire de substitution isolée : PostgreSQL l'enregistrerait comme U+FFFD. */
const LONE_SURROGATE = /\p{Cs}/u;

/** Longueur en points de code : une émoticône hors du plan de base compte pour un caractère. */
function characterCount(text: string): number {
  return Array.from(text).length;
}

function hasLengthBetween(text: string, min: number, max: number): boolean {
  const length = characterCount(text);
  return length >= min && length <= max;
}

/**
 * Nom déjà passé par `trim()` : 1 à 60 caractères, sans caractère de contrôle (saut de ligne
 * compris) ni demi-paire isolée. Un nom non vide après `trim()` respecte aussi le `CHECK` SQL
 * `name ~ '[^[:space:]]'`. Un nom entouré d'espaces est refusé : le normaliser d'abord.
 */
export function isValidGroupChatName(name: string): boolean {
  if (name !== name.trim()) return false;
  if (CONTROL_CHARACTER.test(name) || LONE_SURROGATE.test(name)) return false;
  return hasLengthBetween(name, GROUP_CHAT_NAME_MIN_LENGTH, GROUP_CHAT_NAME_MAX_LENGTH);
}

/** Nom saisi débarrassé de ses espaces de début et de fin, ou `null` s'il reste invalide. */
export function normalizeGroupChatName(raw: string): string | null {
  const name = raw.trim();
  return isValidGroupChatName(name) ? name : null;
}

/**
 * Texte déjà passé par `trim()` : 1 à 2 000 caractères, sauts de ligne permis, aucun autre
 * caractère de contrôle (ni NUL, ni tabulation, ni retour chariot) ni demi-paire isolée.
 */
export function isValidGroupChatMessageText(text: string): boolean {
  if (text !== text.trim()) return false;
  if (CONTROL_CHARACTER_EXCEPT_NEWLINE.test(text) || LONE_SURROGATE.test(text)) return false;
  return hasLengthBetween(text, GROUP_CHAT_MESSAGE_MIN_LENGTH, GROUP_CHAT_MESSAGE_MAX_LENGTH);
}

/** Texte saisi débarrassé de ses espaces et sauts de ligne de bord, ou `null` s'il reste invalide. */
export function normalizeGroupChatMessageText(raw: string): string | null {
  const text = raw.trim();
  return isValidGroupChatMessageText(text) ? text : null;
}

/**
 * Aperçu d'un texte : ses 160 premiers caractères comptés en points de code, donc sans jamais
 * couper une émoticône hors du plan de base, puis sans espace ni saut de ligne final. Aucun
 * signe de troncature n'est ajouté. `LEFT(body, 160)` de PostgreSQL suivi de cette fonction
 * donne le même résultat que cette fonction seule.
 */
export function groupChatPreview(text: string): string {
  const characters = Array.from(text);
  const kept =
    characters.length > GROUP_CHAT_PREVIEW_LENGTH
      ? characters.slice(0, GROUP_CHAT_PREVIEW_LENGTH).join('')
      : text;
  return kept.trimEnd();
}

/** Dernier message d'un groupe dans la liste : son texte (message ou nom) réduit à l'aperçu. */
export function toGroupChatPreview(message: GroupChatMessage): GroupChatMessage {
  if (message.text === null) return message;
  return { ...message, text: groupChatPreview(message.text) };
}

/** Ce qu'il faut pour construire un message : sa ligne stockée et ses joueurs. */
export interface GroupChatMessageParts {
  id: string;
  type: GroupChatMessageType;
  sender: GroupChatPlayer;
  /** Joueur ajouté (`member_added`), sinon `null`. */
  target: GroupChatPlayer | null;
  /** Texte ou nom (`text`, `created`, `renamed`), sinon `null`, et pour un message supprimé. */
  body: string | null;
  createdAt: Date;
  /** Dernière modification (`text` seulement), sinon `null`. */
  editedAt: Date | null;
  /** Suppression pour tout le monde (`text` seulement). */
  deleted: boolean;
  /** Message cité, déjà construit pour le lecteur par `toGroupChatReply` (`text` seulement). */
  replyTo: GroupChatReply | null;
}

/**
 * Message renvoyé par l'API, construit de la même façon par les deux dépôts. Les contraintes
 * `CHECK` de `group_chat_messages` excluent toute autre combinaison : elle lève une erreur
 * plutôt que de renvoyer un message mal formé.
 */
export function toGroupChatMessage(parts: GroupChatMessageParts): GroupChatMessage {
  const { id, sender, target, body, createdAt } = parts;
  // Modification, suppression et réponse n'existent que pour les messages `text`.
  const plain = { editedAt: null, deleted: false, replyTo: null };
  const isPlainEvent = !parts.deleted && parts.editedAt === null && parts.replyTo === null;
  switch (parts.type) {
    case 'text':
      // Supprimé : texte de remplacement fixe, sans heure de modification ni message cité.
      if (parts.deleted && body === null && target === null && parts.replyTo === null) {
        return {
          id,
          type: 'text',
          sender,
          target: null,
          text: DELETED_MESSAGE_TEXT,
          createdAt,
          editedAt: null,
          deleted: true,
          replyTo: null,
        };
      }
      if (!parts.deleted && body !== null && target === null) {
        return {
          id,
          type: 'text',
          sender,
          target: null,
          text: body,
          createdAt,
          editedAt: parts.editedAt,
          deleted: false,
          replyTo: parts.replyTo,
        };
      }
      break;
    case 'created':
      if (isPlainEvent && target === null) {
        return { id, type: 'created', sender, target: null, text: body, createdAt, ...plain };
      }
      break;
    case 'renamed':
      if (isPlainEvent && body !== null && target === null) {
        return { id, type: 'renamed', sender, target: null, text: body, createdAt, ...plain };
      }
      break;
    case 'member_added':
      if (isPlainEvent && body === null && target !== null) {
        return { id, type: 'member_added', sender, target, text: null, createdAt, ...plain };
      }
      break;
    case 'member_left':
      if (isPlainEvent && body === null && target === null) {
        return { id, type: 'member_left', sender, target: null, text: null, createdAt, ...plain };
      }
      break;
  }
  throw new Error(`Message de groupe incohérent (${parts.type}) : ${id}`);
}

/**
 * Message cité tel que le dépôt le lit : son auteur, son texte et sa visibilité pour le lecteur
 * (`isGroupChatQuotedVisible`, recopiée en SQL par PostgreSQL). `sender` et `body` peuvent être
 * `null` quand il est indisponible : PostgreSQL ne les lit pas.
 */
export interface GroupChatQuotedParts {
  id: string;
  sender: GroupChatPlayer | null;
  body: string | null;
  deleted: boolean;
  visible: boolean;
}

/**
 * Message cité au-dessus d'une réponse, pour le lecteur : `null` sans message cité (pas une
 * réponse, ou message effacé avec le compte de son auteur) ; `unavailable` sans auteur ni texte
 * s'il ne le voit pas ; `deleted` avec son auteur, sans texte ; sinon `visible` avec l'extrait.
 */
export function toGroupChatReply(quoted: GroupChatQuotedParts | null): GroupChatReply | null {
  if (quoted === null) return null;
  const { id } = quoted;
  if (!quoted.visible) return { id, sender: null, text: null, state: 'unavailable' };
  if (quoted.sender === null) throw new Error(`Auteur du message cité illisible : ${id}`);
  if (quoted.deleted) return { id, sender: quoted.sender, text: null, state: 'deleted' };
  if (quoted.body === null) throw new Error(`Texte du message cité illisible : ${id}`);
  return { id, sender: quoted.sender, text: replyPreview(quoted.body), state: 'visible' };
}

/**
 * Message visible du lecteur : ni son auteur ni, pour `member_added`, le joueur ajouté ne font
 * partie de `invisibleIds`, les joueurs que le lecteur ne voit pas (bloqués dans un sens ou
 * l'autre, comptes restreints par la modération). Ce qui vient du lecteur lui reste visible.
 * En SQL : `NOT (x = ANY($hidden))` et un `NOT EXISTS` sur un joueur `restrictedAccountSql`,
 * pour l'auteur comme pour la cible, avant toute limite.
 */
export function isGroupChatMessageVisible(
  message: Pick<StoredGroupChatMessage, 'senderId' | 'targetId'>,
  readerId: string,
  invisibleIds: ReadonlySet<string>,
): boolean {
  const isHidden = (playerId: string) => playerId !== readerId && invisibleIds.has(playerId);
  if (isHidden(message.senderId)) return false;
  return message.targetId === null || !isHidden(message.targetId);
}

/**
 * Message de l'historique du membre : à partir de son arrivée, son propre événement d'arrivée
 * compris. Vaut aussi pour les repères `before` et `through`, cherchés sans filtre de visibilité.
 */
export function isInGroupChatHistory(
  position: number,
  membership: Pick<GroupChatMembership, 'joinedPosition'>,
): boolean {
  return position >= membership.joinedPosition;
}

/**
 * Message cité visible du lecteur : dans son historique (pas antérieur à son arrivée) et visible
 * (`isGroupChatMessageVisible` : auteur ni bloqué dans un sens ou l'autre ni sanctionné). Sinon,
 * la réponse le montre `unavailable`, sans auteur ni texte.
 */
export function isGroupChatQuotedVisible(
  quoted: Pick<StoredGroupChatMessage, 'position' | 'senderId' | 'targetId'>,
  membership: Pick<GroupChatMembership, 'playerId' | 'joinedPosition'>,
  invisibleIds: ReadonlySet<string>,
): boolean {
  return (
    isInGroupChatHistory(quoted.position, membership) &&
    isGroupChatMessageVisible(quoted, membership.playerId, invisibleIds)
  );
}

/**
 * Cible valable d'une réponse : un message `text` non supprimé du même groupe, que l'auteur de
 * la réponse voit (`isGroupChatQuotedVisible`). Sinon l'envoi est refusé (`REPLY_UNAVAILABLE`).
 */
export function isValidGroupChatReplyTarget(
  quoted: Pick<StoredGroupChatMessage, 'groupId' | 'type' | 'deletedAt' | 'position' | 'senderId' | 'targetId'>,
  membership: Pick<GroupChatMembership, 'groupId' | 'playerId' | 'joinedPosition'>,
  invisibleIds: ReadonlySet<string>,
): boolean {
  return (
    quoted.groupId === membership.groupId &&
    quoted.type === 'text' &&
    quoted.deletedAt === null &&
    isGroupChatQuotedVisible(quoted, membership, invisibleIds)
  );
}

/**
 * Non-lu du membre : un message `text` non supprimé d'un autre membre, visible pour lui, de
 * position supérieure à son filigrane de lecture et à son arrivée. Les événements système ne
 * comptent jamais.
 */
export function isUnreadGroupChatMessage(
  message: Pick<StoredGroupChatMessage, 'position' | 'type' | 'senderId' | 'targetId' | 'deletedAt'>,
  membership: Pick<GroupChatMembership, 'playerId' | 'joinedPosition' | 'lastReadPosition'>,
  invisibleIds: ReadonlySet<string>,
): boolean {
  return (
    message.type === 'text' &&
    message.deletedAt === null &&
    message.senderId !== membership.playerId &&
    message.position > membership.lastReadPosition &&
    message.position > membership.joinedPosition &&
    isGroupChatMessageVisible(message, membership.playerId, invisibleIds)
  );
}

/**
 * Filigrane après `PUT …/read-state` : le plus haut entre l'actuel et la position du repère.
 * Un repère plus ancien ne fait rien reculer.
 */
export function advanceGroupChatReadPosition(current: number, throughPosition: number): number {
  return Math.max(current, throughPosition);
}

/**
 * Clé de tri de la liste des groupes, du plus récemment actif au plus ancien : position du
 * dernier message visible de l'historique du lecteur, événements compris, sinon de son arrivée.
 */
export function groupChatActivityPosition(
  lastVisiblePosition: number | null,
  joinedPosition: number,
): number {
  return lastVisiblePosition ?? joinedPosition;
}

/** Ajout qui dépasserait 25 membres ; `memberCount` compte tous les membres actuels, masqués compris. */
export function exceedsGroupChatCapacity(memberCount: number, additions: number): boolean {
  return memberCount + additions > GROUP_CHAT_MAX_MEMBERS;
}

/** Joueur qui ne peut rejoindre aucun autre groupe : il appartient déjà à 100 groupes. */
export function hasReachedGroupChatLimit(groupCount: number): boolean {
  return groupCount >= GROUP_CHAT_MAX_GROUPS_PER_PLAYER;
}

/** Identifiants sans doublon, casse ignorée (refus des schémas Zod). */
export function hasDistinctPlayerIds(playerIds: readonly string[]): boolean {
  return new Set(playerIds.map((id) => id.toLowerCase())).size === playerIds.length;
}

function isValidSelection(
  playerIds: readonly string[],
  ownId: string,
  min: number,
  max: number,
): boolean {
  if (playerIds.length < min || playerIds.length > max) return false;
  const own = ownId.toLowerCase();
  return hasDistinctPlayerIds(playerIds) && !playerIds.some((id) => id.toLowerCase() === own);
}

/** Amis choisis à la création : 2 à 24 identifiants distincts, sans celui du créateur. */
export function isValidGroupChatCreationSelection(
  memberIds: readonly string[],
  creatorId: string,
): boolean {
  return isValidSelection(
    memberIds,
    creatorId,
    GROUP_CHAT_MIN_INITIAL_FRIENDS,
    GROUP_CHAT_MAX_INITIAL_FRIENDS,
  );
}

/** Joueurs à ajouter : 1 à 24 identifiants distincts, sans celui de l'auteur de l'ajout. */
export function isValidGroupChatAddition(playerIds: readonly string[], requesterId: string): boolean {
  return isValidSelection(playerIds, requesterId, GROUP_CHAT_MIN_ADDITIONS, GROUP_CHAT_MAX_ADDITIONS);
}

/**
 * Réessai identique d'une création (même `clientGroupId`) : même nom que l'événement `created`
 * (égalité exacte des noms normalisés) et même ensemble de membres que ceux arrivés à cet
 * événement, créateur compris, ordre et casse ignorés. `initial.memberIds` : les membres actuels
 * dont l'arrivée est l'événement `created`. Un renommage ou un ajout ne change pas ce contenu ;
 * le départ d'un membre de la création, ou du créateur, le rend différent (409).
 */
export function isSameGroupChatCreation(
  request: { creatorId: string; name: string | null; memberIds: readonly string[] },
  initial: { name: string | null; memberIds: readonly string[] },
): boolean {
  if (request.name !== initial.name) return false;
  const requested = new Set(
    [request.creatorId, ...request.memberIds].map((id) => id.toLowerCase()),
  );
  const existing = new Set(initial.memberIds.map((id) => id.toLowerCase()));
  return requested.size === existing.size && [...requested].every((id) => existing.has(id));
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Ordre des joueurs dans les listes : pseudo sans tenir compte de la casse, puis identifiant. */
export function compareGroupChatPlayers(
  a: { id: string; username: string },
  b: { id: string; username: string },
): number {
  return (
    a.username.toLowerCase().localeCompare(b.username.toLowerCase()) || compareIds(a.id, b.id)
  );
}
