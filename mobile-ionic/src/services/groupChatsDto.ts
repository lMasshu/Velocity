import { toTeamPlayer, toValidList, type TeamPlayerDto } from "./teamsDto";

/*
 * Discussions de groupe entre amis réciproques : objets renvoyés par l'API d'après le contrat
 * de docs/api-reference.md (« Discussions de groupe »), leurs validateurs, les bornes et la
 * préparation des saisies, et les messages d'erreur exacts de l'API.
 *
 * Le mobile n'a pas Zod : chaque validateur reçoit une valeur JSON brute et renvoie l'objet
 * typé, recopié champ par champ (un champ inconnu n'est jamais transmis), ou `null` s'il est
 * illisible. Dans une liste, une entrée illisible ou d'un type de message inconnu (API plus
 * récente) est écartée sans faire échouer les autres, et l'ordre de l'API est conservé.
 *
 * Les joueurs complets (amis réciproques, membres du détail d'un groupe) ont les mêmes champs
 * que ceux des équipes : ils reprennent `TeamPlayerDto` et son validateur `toTeamPlayer`.
 */

/* ------------------------------------------------------------------------------------------ */
/* Bornes du contrat, pour prévenir un refus avant l'envoi.                                   */
/* ------------------------------------------------------------------------------------------ */

/** Membres au plus par groupe, créateur compris, joueurs masqués et comptes sanctionnés aussi. */
export const GROUP_CHAT_MAX_MEMBERS = 25;

/** Amis choisis à la création, sans le créateur : le groupe compte alors de 3 à 25 membres. */
export const GROUP_CHAT_MIN_INITIAL_FRIENDS = 2;
export const GROUP_CHAT_MAX_INITIAL_FRIENDS = GROUP_CHAT_MAX_MEMBERS - 1;

/** Amis ajoutés en une fois : un au moins, 24 au plus. */
export const GROUP_CHAT_MAX_ADDITIONS = GROUP_CHAT_MAX_MEMBERS - 1;

/** Groupes au plus par joueur : la liste de mes groupes tient toujours en une réponse. */
export const GROUP_CHAT_MAX_GROUPS = 100;

/** Longueurs en caractères (points de code : une émoticône compte pour un), bords retirés. */
export const GROUP_CHAT_NAME_MAX_LENGTH = 60;
export const GROUP_CHAT_MESSAGE_MAX_LENGTH = 2000;

/* ------------------------------------------------------------------------------------------ */
/* Messages d'erreur de l'API.                                                                */
/* ------------------------------------------------------------------------------------------ */

/**
 * Messages exacts (`error`) qui distinguent deux refus de même statut (contrat, « Messages
 * d'erreur »). L'application affiche ses propres textes, rédigés pour l'écran,
 * et s'en sert seulement pour choisir lequel.
 */
export const GROUP_CHAT_API_ERRORS = {
  /**
   * 404 de toute route avec `:groupId` : groupe inconnu, ou je n'en suis pas (ou plus) membre.
   * Au départ, il signale un départ déjà fait, à traiter comme réussi.
   */
  groupNotFound: "Discussion introuvable.",
  /** 404 de la création ou de l'ajout : joueur inconnu, sanctionné ou bloqué. */
  playerNotFound: "Joueur introuvable.",
  /** 404 du repère de lecture, à ignorer : le relevé suivant dira si la discussion a disparu. */
  messageNotFound: "Message introuvable dans la discussion.",
  /** 403 de la création ou de l'ajout. */
  notMutualFriend: "Il faut vous suivre mutuellement pour ajouter ce joueur.",
  /** 409 de la création : même `clientGroupId` pour un autre contenu, ou un membre est parti. */
  creationConflict: "Cette création est déjà associée à un autre groupe.",
  /** 409 de la création : je fais déjà partie de 100 groupes. */
  creatorGroupLimit: "Tu fais déjà partie de 100 groupes.",
  /** 409 de la création ou de l'ajout. */
  memberGroupLimit: "Un des joueurs choisis fait déjà partie de 100 groupes.",
  /** 409 de l'ajout : plus de 25 membres, membres que je ne vois pas compris. */
  groupFull: "Ce groupe est complet.",
  /** 409 de l'envoi : même `clientMessageId` pour un autre groupe ou un autre texte. */
  messageConflict: "Cet envoi est déjà associé à un autre message.",
} as const;

/* ------------------------------------------------------------------------------------------ */
/* Objets renvoyés par l'API et corps envoyés.                                                */
/* ------------------------------------------------------------------------------------------ */

/** Joueur réduit : auteur ou cible d'un message, avatar de l'aperçu d'un groupe. */
export interface GroupChatPlayerDto {
  id: string;
  username: string;
  /** Chemin de la photo (à passer à `apiClient.resolveUrl`), `null` sans photo. */
  avatarUrl: string | null;
  /** Cadre d’avatar équipé ; `null` sans cadre ou face à une API qui ne le renvoie pas. */
  equippedFrame: string | null;
}

/**
 * État du message cité pour le lecteur : `unavailable` s'il ne le voit pas (antérieur à son
 * arrivée, auteur bloqué ou sanctionné), sans auteur ni texte.
 */
export type GroupChatQuoteState = "visible" | "deleted" | "unavailable";

/** Message cité par une réponse, réduit à ses 160 premiers caractères. */
export interface GroupChatQuoteDto {
  id: string;
  /** `null` si le message cité est indisponible pour le lecteur. */
  sender: GroupChatPlayerDto | null;
  /** `null` si le message cité est supprimé ou indisponible. */
  text: string | null;
  state: GroupChatQuoteState;
}

interface GroupChatMessageBaseDto {
  id: string;
  /** Auteur du message ou de l'action. */
  sender: GroupChatPlayerDto;
  /** Ne croît pas forcément d'un message au suivant : garder l'ordre de l'API. */
  createdAt: string;
}

/** Message écrit par un membre : une bulle, avec son auteur sur les bulles reçues. */
export interface GroupChatTextMessageDto extends GroupChatMessageBaseDto {
  type: "text";
  /**
   * Texte complet dans la discussion ; ses 160 premiers caractères dans la liste des groupes.
   * L'API ne renvoie plus les messages supprimés ; une API antérieure les renvoyait avec
   * « Message supprimé ».
   */
  text: string;
  target: null;
  /** Dernière modification ; `null` jamais modifié, supprimé, ou face à une API antérieure. */
  editedAt: string | null;
  /** Supprimé pour tout le monde ; `false` face à une API antérieure. */
  deleted: boolean;
  /** Message cité ; `null` sans réponse, cité effacé avec son compte, ou API antérieure. */
  replyTo: GroupChatQuoteDto | null;
}

/** Création du groupe (`text` : nom initial, `null` pour un groupe créé sans nom). */
export interface GroupChatCreatedEventDto extends GroupChatMessageBaseDto {
  type: "created";
  text: string | null;
  target: null;
}

/** Renommage du groupe (`text` : nouveau nom). */
export interface GroupChatRenamedEventDto extends GroupChatMessageBaseDto {
  type: "renamed";
  text: string;
  target: null;
}

/** Ajout de `target` par l'auteur de l'événement. */
export interface GroupChatMemberAddedEventDto extends GroupChatMessageBaseDto {
  type: "member_added";
  text: null;
  target: GroupChatPlayerDto;
}

/** Départ de l'auteur de l'événement. */
export interface GroupChatMemberLeftEventDto extends GroupChatMessageBaseDto {
  type: "member_left";
  text: null;
  target: null;
}

/** Message ou événement système (une ligne centrée, sans bulle), selon `type`. */
export type GroupChatMessageDto =
  | GroupChatTextMessageDto
  | GroupChatCreatedEventDto
  | GroupChatRenamedEventDto
  | GroupChatMemberAddedEventDto
  | GroupChatMemberLeftEventDto;

export type GroupChatMessageType = GroupChatMessageDto["type"];

/** Groupe dans la liste (`GET /api/group-chats`) : tout dépend du lecteur, sauf `id` et `name`. */
export interface GroupChatSummaryDto {
  id: string;
  /** `null` sans nom : le titre se compose avec `members` et `memberCount` (`groupChatTitle`). */
  name: string | null;
  /** Membres que je vois, moi compris : 1 au moins. Un membre masqué n'y compte pas. */
  memberCount: number;
  /** Trois autres membres visibles au plus, par pseudo : les avatars de l'aperçu. */
  members: GroupChatPlayerDto[];
  /**
   * Dernier message visible de mon historique, événements compris, texte réduit à ses 160
   * premiers caractères ; `null` sans message visible, ou s'il est illisible ou d'un type
   * inconnu de cette version (le groupe reste dans la liste).
   */
  lastMessage: GroupChatMessageDto | null;
  /** Mes non-lus dans ce groupe. */
  unreadCount: number;
}

/** Membre dans le détail d'un groupe. */
export interface GroupChatMemberDto {
  /**
   * Joueur complet, comme dans les équipes : il s'utilise partout où un `PublicPlayerDto`
   * est attendu.
   */
  player: TeamPlayerDto;
  /** Heure de sa dernière arrivée. */
  joinedAt: string;
  isMe: boolean;
}

/** Détail d'un groupe (`GET /api/group-chats/:groupId`, création). */
export interface GroupChatDetailsDto {
  id: string;
  /** Nom actuel ; `null` sans nom : le titre se compose avec les autres membres. */
  name: string | null;
  createdAt: string;
  /** Moi en tête, puis les membres que je vois, par pseudo. */
  members: GroupChatMemberDto[];
}

/**
 * Page de la discussion, du plus ancien au plus récent : l'ordre de l'API, jamais un tri par
 * date.
 */
export interface GroupChatMessagePageDto {
  messages: GroupChatMessageDto[];
  /** Repère (`before`) de la page plus ancienne ; `null` au début de mon historique. */
  nextCursor: string | null;
}

/** Corps de `POST /api/group-chats`. */
export interface NewGroupChatDto {
  /**
   * UUID tiré pour ce contenu : gardé à chaque réessai, renouvelé dès que le nom ou la
   * sélection change, et après une création réussie.
   */
  clientGroupId: string;
  /**
   * Nom passé par `normalizeGroupChatName`, ou `null` : chaque membre voit alors les pseudos
   * des autres, jamais un pseudo figé dans le groupe.
   */
  name: string | null;
  /** 2 à 24 amis réciproques distincts, sans moi. */
  memberIds: readonly string[];
}

/** Corps de `POST /api/group-chats/:groupId/messages`. */
export interface NewGroupChatMessageDto {
  /** UUID tiré pour ce message, gardé avec son texte à chaque réessai. */
  clientMessageId: string;
  /** Texte passé par `normalizeGroupChatMessageText`. */
  text: string;
  /** Message auquel celui-ci répond ; absent hors réponse. */
  replyToId?: string;
}

/** Non-lus de `GET /api/messages/unread-count`. */
export interface MessageUnreadCountsDto {
  /** Messages 1 à 1 reçus non lus. */
  unreadCount: number;
  /** Non-lus de tous mes groupes ; 0 face à une API antérieure aux groupes. */
  groupUnreadCount: number;
}

/* ------------------------------------------------------------------------------------------ */
/* Saisies : mêmes règles que l'API.                                                          */
/* ------------------------------------------------------------------------------------------ */

/** Caractère de contrôle (catégorie Unicode Cc) : U+0000 à U+001F et U+007F à U+009F. */
function isControlCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** Demi-paire de substitution isolée, que l'API refuse. */
function isLoneSurrogate(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code >= 0xd800 && code <= 0xdfff;
}

/**
 * Texte déjà débarrassé de ses bords : 1 à `maxLength` caractères comptés en points de code,
 * comme `char_length` de PostgreSQL, sans demi-paire isolée ni caractère de contrôle (sauf le
 * saut de ligne, si `allowNewline`).
 */
function isAcceptedText(
  text: string,
  maxLength: number,
  allowNewline: boolean,
): boolean {
  const characters = Array.from(text);
  const isRefused = (character: string) =>
    isLoneSurrogate(character) ||
    (isControlCharacter(character) && !(allowNewline && character === "\n"));

  return (
    characters.length >= 1 &&
    characters.length <= maxLength &&
    !characters.some(isRefused)
  );
}

/**
 * Nom saisi, prêt à l'envoi : tabulations remplacées par des espaces (le contrat le demande),
 * bords retirés, puis 1 à 60 caractères sans caractère de contrôle, saut de ligne compris.
 * `null` si l'API le refuserait.
 */
export function normalizeGroupChatName(raw: string): string | null {
  const name = raw.replace(/\t/g, " ").trim();
  return isAcceptedText(name, GROUP_CHAT_NAME_MAX_LENGTH, false) ? name : null;
}

/**
 * Message saisi, prêt à l'envoi : tabulations remplacées par des espaces, fins de ligne
 * Windows ramenées au saut de ligne, bords retirés, puis 1 à 2 000 caractères sans autre
 * caractère de contrôle que le saut de ligne. `null` si l'API le refuserait. Le texte
 * renvoyé est celui qu'enregistrera l'API : le garder tel quel pour un réessai.
 */
export function normalizeGroupChatMessageText(raw: string): string | null {
  const text = raw.replace(/\t/g, " ").replace(/\r\n?/g, "\n").trim();
  return isAcceptedText(text, GROUP_CHAT_MESSAGE_MAX_LENGTH, true)
    ? text
    : null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identifiant de groupe bien formé (UUID, casse ignorée) : à vérifier avant d'en faire un
 * chemin ou une requête quand il vient de l'adresse de la page.
 */
export function isGroupChatId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/* ------------------------------------------------------------------------------------------ */
/* Validateurs des réponses de l'API.                                                         */
/* ------------------------------------------------------------------------------------------ */

/** Objet JSON (jamais un tableau) : chaque champ lu est `unknown` jusqu'à sa vérification. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Texte non vide : identifiant, nom, pseudo, message. */
function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Entier positif ou nul. */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Joueur réduit recopié champ par champ ; une photo absente vaut `null`. */
export function toGroupChatPlayer(value: unknown): GroupChatPlayerDto | null {
  if (!isRecord(value)) return null;

  const { id, username, avatarUrl, equippedFrame } = value;
  const isOptionalText = (field: unknown) =>
    field === undefined || field === null || typeof field === "string";
  if (
    !isText(id) ||
    !isText(username) ||
    !isOptionalText(avatarUrl) ||
    !isOptionalText(equippedFrame)
  ) {
    return null;
  }

  return {
    id,
    username,
    avatarUrl: typeof avatarUrl === "string" ? avatarUrl : null,
    equippedFrame: typeof equippedFrame === "string" ? equippedFrame : null,
  };
}

/** Champ absent (API antérieure) ou nul. */
function isMissing(value: unknown): value is null | undefined {
  return value === undefined || value === null;
}

function isQuoteState(value: unknown): value is GroupChatQuoteState {
  return value === "visible" || value === "deleted" || value === "unavailable";
}

/**
 * Message cité. Un message indisponible ne garde ni auteur ni texte, un message supprimé
 * pas de texte, quoi qu'en dise la réponse : le lecteur n'a pas à les voir.
 */
function toGroupChatQuote(value: unknown): GroupChatQuoteDto | null {
  if (!isRecord(value)) return null;

  const { id, text, state } = value;
  const sender = isMissing(value.sender)
    ? null
    : toGroupChatPlayer(value.sender);
  if (
    !isText(id) ||
    !isQuoteState(state) ||
    (!isMissing(value.sender) && sender === null) ||
    (text !== null && typeof text !== "string")
  ) {
    return null;
  }

  // Une citation visible a toujours un auteur et un texte.
  if (state === "visible") {
    return sender && typeof text === "string"
      ? { id, sender, text, state }
      : null;
  }
  return {
    id,
    sender: state === "deleted" ? sender : null,
    text: null,
    state,
  };
}

/**
 * Champs ajoutés aux messages écrits par les réponses, la modification et la suppression.
 * Absents (API antérieure) : `null`, `false`, `null` ; présents, ils doivent avoir le bon
 * type, sinon le message est illisible. `undefined` pour une valeur illisible.
 */
function toTextMessageFields(
  value: Record<string, unknown>,
):
  | Pick<GroupChatTextMessageDto, "editedAt" | "deleted" | "replyTo">
  | undefined {
  const { editedAt, deleted, replyTo } = value;
  if (
    (!isMissing(editedAt) && !isDate(editedAt)) ||
    (deleted !== undefined && typeof deleted !== "boolean")
  ) {
    return undefined;
  }

  const quote = isMissing(replyTo) ? null : toGroupChatQuote(replyTo);
  if (!isMissing(replyTo) && quote === null) return undefined;

  const isDeleted = deleted === true;
  return {
    editedAt: isDeleted || isMissing(editedAt) ? null : editedAt,
    deleted: isDeleted,
    replyTo: isDeleted ? null : quote,
  };
}

/**
 * Message ou événement lisible, selon son type : `text` exigé pour un message ou un
 * renommage, facultatif pour une création (groupe sans nom), `target` exigé pour un ajout ; les champs sans objet pour le type sont
 * ramenés à `null`. Un type inconnu (API plus récente) donne `null`. Un événement ne porte
 * ni modification, ni suppression, ni citation : ces champs sont vérifiés puis ignorés.
 */
export function toGroupChatMessage(value: unknown): GroupChatMessageDto | null {
  if (!isRecord(value)) return null;

  const { id, type, text, createdAt } = value;
  const sender = toGroupChatPlayer(value.sender);
  const fields = toTextMessageFields(value);
  if (!isText(id) || !sender || !isDate(createdAt) || !fields) return null;

  const base = { id, sender, createdAt };
  switch (type) {
    case "text":
      return isText(text)
        ? { ...base, ...fields, type, text, target: null }
        : null;
    case "created":
      return text === null || isText(text)
        ? { ...base, type, text, target: null }
        : null;
    case "renamed":
      return isText(text) ? { ...base, type, text, target: null } : null;
    case "member_added": {
      const target = toGroupChatPlayer(value.target);
      return target ? { ...base, type, text: null, target } : null;
    }
    case "member_left":
      return { ...base, type, text: null, target: null };
    default:
      return null;
  }
}

/** Nom d'un groupe reçu : un texte, ou `null` pour un groupe sans nom. */
function isGroupName(value: unknown): value is string | null {
  return value === null || isText(value);
}

export function toGroupChatSummary(value: unknown): GroupChatSummaryDto | null {
  if (!isRecord(value)) return null;

  const { id, name, memberCount, unreadCount } = value;
  const members = toValidList(value.members, toGroupChatPlayer);
  if (
    !isText(id) ||
    !isGroupName(name) ||
    !isCount(memberCount) ||
    memberCount < 1 ||
    !members ||
    !isCount(unreadCount)
  ) {
    return null;
  }

  // Un dernier message illisible ou d'un type inconnu ne doit pas faire disparaître le groupe.
  const lastMessage = toGroupChatMessage(value.lastMessage);
  return { id, name, memberCount, members, lastMessage, unreadCount };
}

function toGroupChatMember(value: unknown): GroupChatMemberDto | null {
  if (!isRecord(value)) return null;

  const player = toTeamPlayer(value.player);
  const { joinedAt, isMe } = value;
  return player && isDate(joinedAt) && typeof isMe === "boolean"
    ? { player, joinedAt, isMe }
    : null;
}

export function toGroupChatDetails(value: unknown): GroupChatDetailsDto | null {
  if (!isRecord(value)) return null;

  const { id, name, createdAt } = value;
  const members = toValidList(value.members, toGroupChatMember);
  return isText(id) && isGroupName(name) && isDate(createdAt) && members
    ? { id, name, createdAt, members }
    : null;
}

export function toGroupChatMessagePage(
  value: unknown,
): GroupChatMessagePageDto | null {
  if (!isRecord(value)) return null;

  const messages = toValidList(value.messages, toGroupChatMessage);
  const { nextCursor } = value;
  return messages && (nextCursor === null || isText(nextCursor))
    ? { messages, nextCursor }
    : null;
}

/**
 * Compteurs de non-lus. Une API antérieure aux groupes ne renvoie pas `groupUnreadCount`
 * (compté 0) ; une valeur présente mais illisible rend la réponse illisible.
 */
export function toMessageUnreadCounts(
  value: unknown,
): MessageUnreadCountsDto | null {
  if (!isRecord(value)) return null;

  const { unreadCount, groupUnreadCount } = value;
  if (!isCount(unreadCount)) return null;
  if (groupUnreadCount === undefined || groupUnreadCount === null) {
    return { unreadCount, groupUnreadCount: 0 };
  }

  return isCount(groupUnreadCount) ? { unreadCount, groupUnreadCount } : null;
}
