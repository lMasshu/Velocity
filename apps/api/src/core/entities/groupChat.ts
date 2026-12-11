import type { PublicPlayer } from './player.js';

/**
 * Discussions de groupe entre amis réciproques, sur le modèle de Strava (25 membres au plus,
 * créateur compris), à côté de la messagerie 1 à 1 qui ne change pas. Contrat HTTP :
 * docs/api-reference.md, « Discussions de groupe ». Règles pures : `services/groupChatRules.ts`.
 * Garanties de stockage (transactions, verrous, filtres par lecteur) : `ports/groupChatRepository.ts`.
 *
 * Les positions sont internes : chaque message reçoit une position d'une séquence propre aux
 * groupes (BIGINT en PostgreSQL), attribuée sous le verrou du groupe, jamais exposée par l'API.
 */

/**
 * Types de message. `text` est écrit par un membre ; les autres sont des événements système,
 * rangés dans le même ordre que les messages :
 * - `created` : création du groupe (auteur : le créateur, texte : le nom initial, `null` pour un
 *   groupe créé sans nom) ;
 * - `member_added` : ajout d'un joueur (auteur : le membre qui ajoute, cible : le joueur ajouté) ;
 * - `member_left` : départ de son auteur ;
 * - `renamed` : changement de nom (auteur : le membre qui renomme, texte : le nouveau nom).
 */
export const GROUP_CHAT_MESSAGE_TYPES = [
  'text',
  'created',
  'member_added',
  'member_left',
  'renamed',
] as const;
export type GroupChatMessageType = (typeof GROUP_CHAT_MESSAGE_TYPES)[number];

/** Groupe (ligne de `group_chats`). */
export interface GroupChat {
  id: string;
  /**
   * Nom actuel, normalisé par `normalizeGroupChatName` ; `null` pour un groupe créé sans nom et
   * jamais renommé. Aucun pseudo n'y est alors figé : le client compose le nom de chaque lecteur
   * avec les membres qu'il voit.
   */
  name: string | null;
  /** Créateur ; `null` si son compte a été supprimé (`ON DELETE SET NULL`). */
  createdBy: string | null;
  /** Identifiant de création fourni par le client : un réessai du créateur ne crée pas deux groupes. */
  clientGroupId: string;
  createdAt: Date;
}

/**
 * Appartenance d'un joueur à un groupe (ligne de `group_chat_members`). Les positions sont des
 * nombres dans le dépôt en mémoire ; PostgreSQL compare ses BIGINT en SQL et ne les lit pas.
 */
export interface GroupChatMembership {
  groupId: string;
  playerId: string;
  /** Membre qui l'a ajouté ; `null` pour le créateur ou si ce compte a été supprimé. */
  addedBy: string | null;
  /**
   * Position de son événement d'arrivée : `created` pour les membres de la création, son propre
   * `member_added` ensuite. Son historique commence là ; réajouté, il repart de son nouvel ajout.
   */
  joinedPosition: number;
  /** Filigrane de lecture : tout message de position inférieure ou égale est lu. */
  lastReadPosition: number;
  /** Heure de sa dernière arrivée. */
  joinedAt: Date;
}

/** Message tel que stocké (ligne de `group_chat_messages`), avant la vue d'un lecteur. */
export interface StoredGroupChatMessage {
  id: string;
  groupId: string;
  position: number;
  type: GroupChatMessageType;
  /** Auteur du message ou de l'action. */
  senderId: string;
  /** Joueur ajouté, pour `member_added` seulement ; `null` sinon. */
  targetId: string | null;
  /** Identifiant d'envoi fourni par le client, pour `text` seulement ; `null` sinon. */
  clientMessageId: string | null;
  /**
   * Texte (`text`), nom initial (`created`, `null` pour un groupe créé sans nom) ou nouveau nom
   * (`renamed`) ; `null` sinon.
   */
  body: string | null;
  createdAt: Date;
}

/** Joueur réduit : auteur ou cible d'un message, avatar de l'aperçu d'un groupe. */
export interface GroupChatPlayer {
  id: string;
  username: string;
  /** Chemin de la photo (voir `avatarPath`), `null` sans photo. */
  avatarUrl: string | null;
  /** Cadre d'avatar équipé (Récompenses), `null` sans cadre. */
  equippedFrame: string | null;
}

interface GroupChatMessageBase {
  id: string;
  sender: GroupChatPlayer;
  createdAt: Date;
}

/** Message écrit par un membre : 1 à 2 000 caractères, sauts de ligne permis. */
export interface GroupChatTextMessage extends GroupChatMessageBase {
  type: 'text';
  text: string;
  target: null;
}

/** Création du groupe (`text` : nom initial, `null` pour un groupe créé sans nom). */
export interface GroupChatCreatedEvent extends GroupChatMessageBase {
  type: 'created';
  text: string | null;
  target: null;
}

/** Renommage du groupe (`text` : nouveau nom). */
export interface GroupChatRenamedEvent extends GroupChatMessageBase {
  type: 'renamed';
  text: string;
  target: null;
}

/** Ajout d'un joueur par l'auteur de l'événement. */
export interface GroupChatMemberAddedEvent extends GroupChatMessageBase {
  type: 'member_added';
  text: null;
  target: GroupChatPlayer;
}

/** Départ de l'auteur de l'événement. */
export interface GroupChatMemberLeftEvent extends GroupChatMessageBase {
  type: 'member_left';
  text: null;
  target: null;
}

/** Message vu par un lecteur : même forme pour tous les types, `text` et `target` à `null` sinon. */
export type GroupChatMessage =
  | GroupChatTextMessage
  | GroupChatCreatedEvent
  | GroupChatRenamedEvent
  | GroupChatMemberAddedEvent
  | GroupChatMemberLeftEvent;

/**
 * Groupe dans la liste du lecteur (`GET /api/group-chats`). Tout dépend du lecteur, sauf `id`
 * et `name` : un joueur qu'il ne voit pas (blocage dans un sens ou l'autre, compte sanctionné)
 * n'est ni compté, ni montré, ni auteur ou cible de `lastMessage`.
 */
export interface GroupChatSummary {
  id: string;
  /** Nom actuel ; `null` sans nom : le client le compose avec `members` et `memberCount`. */
  name: string | null;
  /** Membres visibles du lecteur, lui compris : 1 au moins. */
  memberCount: number;
  /** Trois autres membres visibles au plus, par pseudo (casse ignorée) puis identifiant. */
  members: GroupChatPlayer[];
  /**
   * Dernier message visible de son historique, événements compris, texte réduit par
   * `groupChatPreview` ; `null` si aucun message de son historique ne lui est visible.
   */
  lastMessage: GroupChatMessage | null;
  /** Ses non-lus dans ce groupe (`isUnreadGroupChatMessage`). */
  unreadCount: number;
}

/** Membre visible du lecteur dans le détail du groupe. */
export interface GroupChatMemberView {
  player: PublicPlayer;
  /** Heure de sa dernière arrivée. */
  joinedAt: Date;
  /** Le lecteur lui-même. */
  isMe: boolean;
}

/** Détail d'un groupe vu par un membre (`GET /api/group-chats/:groupId`, création). */
export interface GroupChatDetails {
  id: string;
  /** Nom actuel ; `null` sans nom : le client le compose avec les autres membres visibles. */
  name: string | null;
  createdAt: Date;
  /** Membres visibles du lecteur : lui en tête, puis par pseudo (casse ignorée), puis identifiant. */
  members: GroupChatMemberView[];
}
