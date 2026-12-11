import type { GroupChatDetails, GroupChatMessage, GroupChatSummary } from '../entities/groupChat.js';
import type { PublicPlayer } from '../entities/player.js';
import type { GroupChatRefusal, IGroupChatRepository } from '../ports/groupChatRepository.js';
import type { IModerationRepository } from '../ports/moderationRepository.js';
import {
  GROUP_CHAT_PAGE_MAX_LIMIT,
  GROUP_CHAT_PAGE_MIN_LIMIT,
  isValidGroupChatAddition,
  isValidGroupChatCreationSelection,
  normalizeGroupChatMessageText,
  normalizeGroupChatName,
} from './groupChatRules.js';

/**
 * Refus d'une action sur les discussions de groupe. La route le traduit en réponse HTTP (statut
 * et message exacts du contrat, docs/api-reference.md, « Discussions de groupe »).
 */
export type GroupChatActionRefusal =
  /** Création : nom invalide, ou choix de 2 à 24 amis invalide (son propre identifiant, doublon). */
  | 'invalid-creation'
  /** Renommage : nom invalide. */
  | 'invalid-name'
  /** Ajout : choix de 1 à 24 joueurs invalide (son propre identifiant, doublon). */
  | 'invalid-addition'
  /** Page de messages : taille hors de 1 à 50. */
  | 'invalid-page'
  /** Envoi ou modification : texte invalide (vide, plus de 2 000 caractères, caractère de contrôle). */
  | 'invalid-message'
  | GroupChatRefusal;

export class GroupChatActionError extends Error {
  constructor(readonly refusal: GroupChatActionRefusal) {
    super(`Action de discussion de groupe refusée : ${refusal}`);
    this.name = 'GroupChatActionError';
  }
}

/** Corps d'une création, déjà validé par le schéma de la route (identifiants en minuscules). */
export interface GroupChatCreation {
  clientGroupId: string;
  /** Nom saisi, ou `null` (champ absent) pour un groupe créé sans nom. */
  name: string | null;
  memberIds: readonly string[];
}

/** Page demandée, déjà validée par le schéma de la route (identifiant en minuscules). */
export interface GroupChatPageQuery {
  /** Identifiant du plus ancien message de la page précédente (`nextCursor`) ; absent pour les plus récents. */
  before?: string;
  /** Messages au plus, de 1 à 50. */
  limit: number;
}

/** Page de messages vue par un membre. */
export interface GroupChatMessagePage {
  /** Messages et événements visibles de son historique, du plus ancien au plus récent. */
  messages: GroupChatMessage[];
  /** Identifiant du plus ancien message de la page s'il reste plus ancien à lire, sinon `null`. */
  nextCursor: string | null;
}

/** Envoi d'un message, déjà validé par le schéma de la route (identifiants en minuscules). */
export interface GroupChatSubmission {
  /** Identifiant d'envoi tiré par le client, gardé avec son texte à chaque réessai. */
  clientMessageId: string;
  text: string;
  /** Message du groupe auquel il répond ; absent pour un message ordinaire. */
  replyToId?: string;
}

/** Options du service : horloge des modifications et suppressions, `new Date()` par défaut. */
export interface GroupChatServiceOptions {
  now?: () => Date;
}

/**
 * Discussions de groupe entre amis réciproques (contrat : docs/api-reference.md, « Discussions
 * de groupe »). Le joueur est toujours celui du jeton : `playerId` vient de `req.user.sub`.
 *
 * Le service applique les règles qui ne dépendent pas de la base (nom, choix des joueurs, taille
 * de page, texte d'un message), lit les joueurs que le joueur ne voit pas (`hiddenPlayerIds`,
 * blocages dans les deux sens) et traduit chaque refus du dépôt en `GroupChatActionError`. Le
 * dépôt fait les contrôles qui dépendent de l'état de la base (appartenance, amitié, capacité,
 * plafond, repères), dans l'ordre du contrat et dans la transaction qui écrit : seule la première
 * erreur rencontrée est renvoyée.
 */
export class GroupChatService {
  private readonly now: () => Date;

  constructor(
    private readonly groups: IGroupChatRepository,
    private readonly moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
    options: GroupChatServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  /** Amis réciproques visibles, pour choisir les membres d'une création ou d'un ajout. */
  async mutualFriends(playerId: string): Promise<PublicPlayer[]> {
    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    return this.groups.listMutualFriends(playerId, hiddenIds);
  }

  /** Mes groupes tels que je les vois, du plus récemment actif au plus ancien. */
  async listGroups(playerId: string): Promise<GroupChatSummary[]> {
    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    return this.groups.listGroups(playerId, hiddenIds);
  }

  /**
   * Crée un groupe avec 2 à 24 amis réciproques, ou renvoie le groupe déjà créé par un réessai
   * identique (même `clientGroupId`, même nom, mêmes membres).
   */
  async create(playerId: string, creation: GroupChatCreation): Promise<GroupChatDetails> {
    const name = creation.name === null ? null : normalizeGroupChatName(creation.name);
    const invalidName = creation.name !== null && name === null;
    if (invalidName || !isValidGroupChatCreationSelection(creation.memberIds, playerId)) {
      throw new GroupChatActionError('invalid-creation');
    }

    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    const created = await this.groups.create({
      creatorId: playerId,
      clientGroupId: creation.clientGroupId,
      name,
      memberIds: creation.memberIds,
      hiddenIds,
    });
    if (typeof created === 'string') throw new GroupChatActionError(created);
    return created;
  }

  /** Détail d'un groupe dont le joueur est membre ; sinon `group-not-found`. */
  async details(playerId: string, groupId: string): Promise<GroupChatDetails> {
    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    const details = await this.groups.findDetails({ groupId, playerId, hiddenIds });
    if (!details) throw new GroupChatActionError('group-not-found');
    return details;
  }

  /** Renomme le groupe ; le nom actuel ne change rien et n'ajoute aucun événement. */
  async rename(playerId: string, groupId: string, rawName: string): Promise<void> {
    const name = normalizeGroupChatName(rawName);
    if (name === null) throw new GroupChatActionError('invalid-name');

    const renamed = await this.groups.rename({ groupId, playerId, name });
    if (renamed === 'group-not-found') throw new GroupChatActionError(renamed);
  }

  /**
   * Ajoute des amis réciproques du joueur ; ceux qui sont déjà membres sont ignorés. Tout ou
   * rien : un refus n'ajoute personne.
   */
  async addMembers(playerId: string, groupId: string, playerIds: readonly string[]): Promise<void> {
    if (!isValidGroupChatAddition(playerIds, playerId)) {
      throw new GroupChatActionError('invalid-addition');
    }

    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    const added = await this.groups.addMembers({ groupId, requesterId: playerId, playerIds, hiddenIds });
    if (added !== 'added') throw new GroupChatActionError(added);
  }

  /** Quitte le groupe ; le départ du dernier membre le supprime avec ses messages. */
  async leave(playerId: string, groupId: string): Promise<void> {
    const left = await this.groups.leave({ groupId, playerId });
    if (left === 'group-not-found') throw new GroupChatActionError(left);
  }

  /**
   * Page de l'historique du membre, du plus ancien au plus récent. Le dépôt lit un message de
   * plus que la page : s'il existe, des messages visibles plus anciens restent à lire et
   * `nextCursor` désigne le plus ancien de la page, repère de la page suivante.
   */
  async messages(playerId: string, groupId: string, query: GroupChatPageQuery): Promise<GroupChatMessagePage> {
    const { before, limit } = query;
    if (!Number.isInteger(limit) || limit < GROUP_CHAT_PAGE_MIN_LIMIT || limit > GROUP_CHAT_PAGE_MAX_LIMIT) {
      throw new GroupChatActionError('invalid-page');
    }

    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    const newestFirst = await this.groups.listMessages({ groupId, playerId, hiddenIds, before, limit: limit + 1 });
    if (newestFirst === null) throw new GroupChatActionError('group-not-found');

    const page = newestFirst.slice(0, limit).reverse();
    return { messages: page, nextCursor: newestFirst.length > limit ? page[0].id : null };
  }

  /**
   * Envoie un message, éventuellement en réponse à un message du groupe que le joueur voit ; un
   * réessai identique (même identifiant d'envoi, même groupe, même texte normalisé, même message
   * cité) renvoie le message déjà enregistré.
   */
  async send(playerId: string, groupId: string, submission: GroupChatSubmission): Promise<GroupChatMessage> {
    const text = normalizeGroupChatMessageText(submission.text);
    if (text === null) throw new GroupChatActionError('invalid-message');

    const { replyToId } = submission;
    // Les joueurs masqués ne servent qu'à vérifier que l'auteur voit le message cité.
    const hiddenIds = replyToId === undefined ? [] : await this.moderation.hiddenPlayerIds(playerId);
    const sent = await this.groups.send({
      groupId,
      senderId: playerId,
      clientMessageId: submission.clientMessageId,
      text,
      ...(replyToId === undefined ? {} : { replyToId, hiddenIds }),
    });
    if (typeof sent === 'string') throw new GroupChatActionError(sent);
    return sent;
  }

  /**
   * Modifie un de ses messages, moins de 15 minutes après son envoi ; le même texte renvoie le
   * message sans le marquer modifié. Le message garde sa place dans l'historique.
   */
  async editMessage(playerId: string, groupId: string, messageId: string, rawText: string): Promise<GroupChatMessage> {
    const text = normalizeGroupChatMessageText(rawText);
    if (text === null) throw new GroupChatActionError('invalid-message');

    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    const edited = await this.groups.editMessage({ groupId, playerId, messageId, text, now: this.now(), hiddenIds });
    if (typeof edited === 'string') throw new GroupChatActionError(edited);
    return edited;
  }

  /** Supprime un de ses messages pour tout le monde, sans limite de temps ; idempotent. */
  async deleteMessage(playerId: string, groupId: string, messageId: string): Promise<void> {
    const deleted = await this.groups.deleteMessage({ groupId, playerId, messageId, now: this.now() });
    if (deleted !== 'deleted') throw new GroupChatActionError(deleted);
  }

  /**
   * Avance le repère de lecture du membre jusqu'au message `through`, cherché sans filtre de
   * visibilité ; un repère plus ancien ne fait rien reculer.
   */
  async markRead(playerId: string, groupId: string, through: string): Promise<void> {
    const marked = await this.groups.markRead({ groupId, playerId, through });
    if (marked !== 'marked') throw new GroupChatActionError(marked);
  }

  /** Non-lus du joueur dans tous ses groupes (`groupUnreadCount` de la pastille Messages). */
  async unreadCount(playerId: string): Promise<number> {
    const hiddenIds = await this.moderation.hiddenPlayerIds(playerId);
    return this.groups.countUnread(playerId, hiddenIds);
  }
}
