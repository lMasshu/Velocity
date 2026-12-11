import { randomUUID } from 'node:crypto';
import type {
  GroupChat,
  GroupChatDetails,
  GroupChatMembership,
  GroupChatMessage,
  GroupChatMessageType,
  GroupChatPlayer,
  GroupChatSummary,
  StoredGroupChatMessage,
} from '../../../core/entities/groupChat.js';
import {
  activeAccountRestriction,
  avatarPath,
  toPublicPlayer,
  type Player,
  type PublicPlayer,
} from '../../../core/entities/player.js';
import type {
  GroupChatAddition,
  GroupChatAdditionRefusal,
  GroupChatCreationRefusal,
  GroupChatDeparture,
  GroupChatPageRequest,
  GroupChatReader,
  GroupChatReadMark,
  GroupChatRename,
  IGroupChatRepository,
  NewGroupChat,
  NewGroupChatMessage,
} from '../../../core/ports/groupChatRepository.js';
import {
  advanceGroupChatReadPosition,
  compareGroupChatPlayers,
  exceedsGroupChatCapacity,
  groupChatActivityPosition,
  GROUP_CHAT_PREVIEW_MEMBERS,
  hasReachedGroupChatLimit,
  isGroupChatMessageVisible,
  isInGroupChatHistory,
  isSameGroupChatCreation,
  isUnreadGroupChatMessage,
  toGroupChatMessage,
  toGroupChatPreview,
} from '../../../core/services/groupChatRules.js';
import type { InMemoryPlayerRepository } from './inMemoryPlayerRepo.js';
import type { InMemorySocialRepository } from './inMemorySocialRepo.js';

/** Message à enregistrer : texte d'un membre ou événement (`created`, `member_added`…). */
interface NewMessage {
  type: GroupChatMessageType;
  senderId: string;
  targetId?: string;
  /** Identifiant d'envoi du client, pour `text` seulement. */
  clientMessageId?: string;
  body?: string | null;
  createdAt: Date;
}

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const copyMembership = (membership: GroupChatMembership): GroupChatMembership => ({
  ...membership,
  joinedAt: new Date(membership.joinedAt),
});

/**
 * Discussions de groupe en mémoire (tests et développement sans PostgreSQL), mêmes règles que
 * `PgGroupChatRepository` (garanties : `core/ports/groupChatRepository.ts`). Les écritures
 * passent l'une après l'autre (`exclusive`), comme des transactions sous le verrou du groupe :
 * deux ajouts simultanés ne dépassent pas 25 membres. Les positions viennent d'un compteur
 * commun à tous les groupes, comme la séquence de `group_chat_messages.position`.
 */
export class InMemoryGroupChatRepository implements IGroupChatRepository {
  private readonly groups = new Map<string, GroupChat>();
  /** Groupe → (joueur → appartenance). */
  private readonly members = new Map<string, Map<string, GroupChatMembership>>();
  /** Groupe → messages et événements, par position croissante. */
  private readonly messages = new Map<string, StoredGroupChatMessage[]>();
  private position = 0;
  private pendingWrite: Promise<void> = Promise.resolve();

  constructor(
    private readonly players: InMemoryPlayerRepository,
    private readonly social: InMemorySocialRepository,
  ) {}

  async listMutualFriends(playerId: string, hiddenIds: readonly string[]): Promise<PublicPlayer[]> {
    const invisible = this.invisibleIds(hiddenIds);
    return this.players
      .all()
      .filter((player) => player.id !== playerId && !invisible.has(player.id))
      .filter((player) => this.areMutualFriends(playerId, player.id))
      .map(toPublicPlayer)
      .sort(compareGroupChatPlayers);
  }

  async listGroups(playerId: string, hiddenIds: readonly string[]): Promise<GroupChatSummary[]> {
    const invisible = this.invisibleIds(hiddenIds);
    const players = this.playersById();
    const summaries: { summary: GroupChatSummary; activity: number }[] = [];

    for (const [groupId, group] of this.groups) {
      const membership = this.members.get(groupId)?.get(playerId);
      if (!membership) continue;

      const visibleMembers = this.visibleMembers(groupId, playerId, invisible);
      const last = this.visibleHistory(groupId, membership, invisible).at(-1) ?? null;
      summaries.push({
        activity: groupChatActivityPosition(last?.position ?? null, membership.joinedPosition),
        summary: {
          id: group.id,
          name: group.name,
          memberCount: visibleMembers.length,
          members: visibleMembers
            .filter((member) => member.playerId !== playerId)
            .map((member) => this.groupChatPlayer(players, member.playerId))
            .sort(compareGroupChatPlayers)
            .slice(0, GROUP_CHAT_PREVIEW_MEMBERS),
          lastMessage: last ? toGroupChatPreview(this.toMessage(players, last)) : null,
          unreadCount: this.unreadCount(groupId, membership, invisible),
        },
      });
    }

    return summaries
      .sort((a, b) => b.activity - a.activity || compareIds(a.summary.id, b.summary.id))
      .map(({ summary }) => summary);
  }

  async countUnread(playerId: string, hiddenIds: readonly string[]): Promise<number> {
    const invisible = this.invisibleIds(hiddenIds);
    let unread = 0;
    for (const members of this.members.values()) {
      const membership = members.get(playerId);
      if (membership) unread += this.unreadCount(membership.groupId, membership, invisible);
    }
    return unread;
  }

  create(request: NewGroupChat): Promise<GroupChatDetails | GroupChatCreationRefusal> {
    return this.exclusive(() => {
      const existing = [...this.groups.values()].find(
        (group) => group.createdBy === request.creatorId && group.clientGroupId === request.clientGroupId,
      );
      if (existing) return this.retriedCreation(existing, request);

      const refusal = this.creationRefusal(request);
      if (refusal) return refusal;

      const createdAt = new Date();
      const group: GroupChat = {
        id: randomUUID(),
        name: request.name,
        createdBy: request.creatorId,
        clientGroupId: request.clientGroupId,
        createdAt,
      };
      this.groups.set(group.id, group);
      this.members.set(group.id, new Map());
      this.messages.set(group.id, []);

      // L'événement `created` est l'arrivée de tous les membres de la création, créateur compris.
      const created = this.append(group.id, {
        type: 'created',
        senderId: request.creatorId,
        body: request.name,
        createdAt,
      });
      for (const memberId of [request.creatorId, ...request.memberIds]) {
        this.join(group.id, memberId, memberId === request.creatorId ? null : request.creatorId, created);
      }
      return this.details(group, request.creatorId, this.invisibleIds(request.hiddenIds));
    });
  }

  async findDetails(reader: GroupChatReader): Promise<GroupChatDetails | null> {
    const group = this.groups.get(reader.groupId);
    if (!group || !this.isMember(group.id, reader.playerId)) return null;
    return this.details(group, reader.playerId, this.invisibleIds(reader.hiddenIds));
  }

  rename(request: GroupChatRename): Promise<'renamed' | 'unchanged' | 'group-not-found'> {
    return this.exclusive(() => {
      const group = this.groups.get(request.groupId);
      if (!group || !this.isMember(group.id, request.playerId)) return 'group-not-found';
      if (group.name === request.name) return 'unchanged';

      group.name = request.name;
      this.append(group.id, {
        type: 'renamed',
        senderId: request.playerId,
        body: request.name,
        createdAt: new Date(),
      });
      return 'renamed';
    });
  }

  addMembers(request: GroupChatAddition): Promise<'added' | GroupChatAdditionRefusal> {
    return this.exclusive(() => {
      const group = this.groups.get(request.groupId);
      const members = this.members.get(request.groupId);
      if (!group || !members?.has(request.requesterId)) return 'group-not-found';

      // Chaque contrôle porte sur toute la liste avant le suivant, déjà-membres compris.
      const invisible = this.invisibleIds(request.hiddenIds);
      const players = this.playersById();
      if (request.playerIds.some((id) => !players.has(id) || invisible.has(id))) return 'player-not-found';
      if (request.playerIds.some((id) => !this.areMutualFriends(request.requesterId, id))) {
        return 'not-mutual-friend';
      }

      const newcomers = request.playerIds.filter((id) => !members.has(id));
      if (newcomers.length === 0) return 'added';
      if (exceedsGroupChatCapacity(members.size, newcomers.length)) return 'group-full';
      if (newcomers.some((id) => hasReachedGroupChatLimit(this.groupCount(id)))) {
        return 'member-group-limit';
      }

      for (const newcomer of newcomers) {
        const added = this.append(group.id, {
          type: 'member_added',
          senderId: request.requesterId,
          targetId: newcomer,
          createdAt: new Date(),
        });
        this.join(group.id, newcomer, request.requesterId, added);
      }
      return 'added';
    });
  }

  leave(request: GroupChatDeparture): Promise<'left' | 'deleted' | 'group-not-found'> {
    return this.exclusive(() => {
      const members = this.members.get(request.groupId);
      if (!members?.delete(request.playerId)) return 'group-not-found';

      // Dernier membre, masqués et sanctionnés compris : le groupe disparaît avec ses messages.
      if (members.size === 0) {
        this.groups.delete(request.groupId);
        this.members.delete(request.groupId);
        this.messages.delete(request.groupId);
        return 'deleted';
      }

      this.append(request.groupId, {
        type: 'member_left',
        senderId: request.playerId,
        createdAt: new Date(),
      });
      return 'left';
    });
  }

  async listMessages(request: GroupChatPageRequest): Promise<GroupChatMessage[] | null> {
    const membership = this.members.get(request.groupId)?.get(request.playerId);
    if (!membership) return null;

    // Repère cherché dans le groupe sans filtre de visibilité : inconnu, page vide.
    let before = Infinity;
    if (request.before !== undefined) {
      const anchor = (this.messages.get(request.groupId) ?? []).find((message) => message.id === request.before);
      if (!anchor) return [];
      before = anchor.position;
    }

    const players = this.playersById();
    return this.visibleHistory(request.groupId, membership, this.invisibleIds(request.hiddenIds))
      .filter((message) => message.position < before)
      .reverse()
      .slice(0, request.limit)
      .map((message) => this.toMessage(players, message));
  }

  send(message: NewGroupChatMessage): Promise<GroupChatMessage | 'group-not-found' | 'message-conflict'> {
    return this.exclusive(() => {
      if (!this.isMember(message.groupId, message.senderId)) return 'group-not-found';

      // Même identifiant d'envoi : le même message s'il vise le même groupe avec le même texte.
      const submitted = this.findSubmission(message.senderId, message.clientMessageId);
      if (submitted) {
        return submitted.groupId === message.groupId && submitted.body === message.text
          ? this.toMessage(this.playersById(), submitted)
          : 'message-conflict';
      }

      const sent = this.append(message.groupId, {
        type: 'text',
        senderId: message.senderId,
        clientMessageId: message.clientMessageId,
        body: message.text,
        createdAt: new Date(),
      });
      return this.toMessage(this.playersById(), sent);
    });
  }

  markRead(request: GroupChatReadMark): Promise<'marked' | 'group-not-found' | 'message-not-found'> {
    return this.exclusive(() => {
      const membership = this.members.get(request.groupId)?.get(request.playerId);
      if (!membership) return 'group-not-found';

      // Repère de son historique, cherché sans filtre de visibilité.
      const through = (this.messages.get(request.groupId) ?? []).find((message) => message.id === request.through);
      if (!through || !isInGroupChatHistory(through.position, membership)) return 'message-not-found';

      membership.lastReadPosition = advanceGroupChatReadPosition(membership.lastReadPosition, through.position);
      return 'marked';
    });
  }

  /** Appartenance actuelle (copie), ou `null` : pour les tests. */
  membershipOf(groupId: string, playerId: string): GroupChatMembership | null {
    const membership = this.members.get(groupId)?.get(playerId);
    return membership ? copyMembership(membership) : null;
  }

  /** Messages et événements d'un groupe (copies), par position croissante : pour les tests. */
  storedMessages(groupId: string): StoredGroupChatMessage[] {
    return (this.messages.get(groupId) ?? []).map((message) => ({
      ...message,
      createdAt: new Date(message.createdAt),
    }));
  }

  /** Exécute une écriture après les précédentes, comme une transaction sous verrou. */
  private exclusive<T>(write: () => T): Promise<T> {
    const result = this.pendingWrite.then(write);
    this.pendingWrite = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  /**
   * Réessai d'une création : même nom que l'événement `created` et mêmes membres arrivés par
   * cet événement et encore membres, créateur compris ; sinon conflit. Aucune autre vérification.
   */
  private retriedCreation(group: GroupChat, request: NewGroupChat): GroupChatDetails | 'creation-conflict' {
    const created = (this.messages.get(group.id) ?? []).find((message) => message.type === 'created');
    if (!created) return 'creation-conflict';

    const initialMemberIds = [...(this.members.get(group.id)?.values() ?? [])]
      .filter((member) => member.joinedPosition === created.position)
      .map((member) => member.playerId);
    if (!isSameGroupChatCreation(request, { name: created.body ?? null, memberIds: initialMemberIds })) {
      return 'creation-conflict';
    }
    return this.details(group, request.creatorId, this.invisibleIds(request.hiddenIds));
  }

  /** Premier refus d'une nouvelle création, chaque contrôle portant sur toute la liste. */
  private creationRefusal(request: NewGroupChat): GroupChatCreationRefusal | null {
    const invisible = this.invisibleIds(request.hiddenIds);
    const players = this.playersById();
    if (request.memberIds.some((id) => !players.has(id) || invisible.has(id))) return 'player-not-found';
    if (request.memberIds.some((id) => !this.areMutualFriends(request.creatorId, id))) {
      return 'not-mutual-friend';
    }
    if (hasReachedGroupChatLimit(this.groupCount(request.creatorId))) return 'creator-group-limit';
    if (request.memberIds.some((id) => hasReachedGroupChatLimit(this.groupCount(id)))) {
      return 'member-group-limit';
    }
    return null;
  }

  /** Ajoute un message à la fin du groupe, à la position suivante du compteur commun. */
  private append(groupId: string, added: NewMessage): StoredGroupChatMessage {
    const message: StoredGroupChatMessage = {
      id: randomUUID(),
      groupId,
      position: ++this.position,
      type: added.type,
      senderId: added.senderId,
      targetId: added.targetId ?? null,
      clientMessageId: added.clientMessageId ?? null,
      body: added.body ?? null,
      createdAt: added.createdAt,
    };
    this.messages.get(groupId)?.push(message);
    return message;
  }

  /**
   * Message déjà envoyé par ce joueur avec cet identifiant, dans n'importe quel groupe encore
   * existant, comme la contrainte `UNIQUE (sender_id, client_message_id)` : un groupe supprimé
   * emporte ses messages et libère leurs identifiants d'envoi.
   */
  private findSubmission(senderId: string, clientMessageId: string): StoredGroupChatMessage | null {
    for (const messages of this.messages.values()) {
      const submitted = messages.find(
        (message) => message.senderId === senderId && message.clientMessageId === clientMessageId,
      );
      if (submitted) return submitted;
    }
    return null;
  }

  /** Appartenance dont l'arrivée est `arrival` : l'historique et le filigrane partent de là. */
  private join(groupId: string, playerId: string, addedBy: string | null, arrival: StoredGroupChatMessage): void {
    this.members.get(groupId)?.set(playerId, {
      groupId,
      playerId,
      addedBy,
      joinedPosition: arrival.position,
      lastReadPosition: arrival.position,
      joinedAt: new Date(arrival.createdAt),
    });
  }

  private isMember(groupId: string, playerId: string): boolean {
    return this.members.get(groupId)?.has(playerId) ?? false;
  }

  /** Groupes du joueur, pour le plafond de 100. */
  private groupCount(playerId: string): number {
    let count = 0;
    for (const members of this.members.values()) {
      if (members.has(playerId)) count += 1;
    }
    return count;
  }

  /** Chacun suit l'autre. */
  private areMutualFriends(playerId: string, otherId: string): boolean {
    return (
      playerId !== otherId &&
      this.social.isFollowing(playerId, otherId) &&
      this.social.isFollowing(otherId, playerId)
    );
  }

  /** Joueurs que le lecteur ne voit pas : `hiddenIds` (blocages) et comptes restreints. */
  private invisibleIds(hiddenIds: readonly string[]): Set<string> {
    const invisible = new Set(hiddenIds);
    for (const player of this.players.all()) {
      if (activeAccountRestriction(player) !== null) invisible.add(player.id);
    }
    return invisible;
  }

  private playersById(): Map<string, Player> {
    return new Map(this.players.all().map((player) => [player.id, player]));
  }

  /** Membres que le lecteur voit, lui compris. */
  private visibleMembers(groupId: string, readerId: string, invisible: ReadonlySet<string>): GroupChatMembership[] {
    return [...(this.members.get(groupId)?.values() ?? [])].filter(
      (member) => member.playerId === readerId || !invisible.has(member.playerId),
    );
  }

  /** Messages visibles de l'historique du membre, par position croissante. */
  private visibleHistory(
    groupId: string,
    membership: GroupChatMembership,
    invisible: ReadonlySet<string>,
  ): StoredGroupChatMessage[] {
    return (this.messages.get(groupId) ?? []).filter(
      (message) =>
        isInGroupChatHistory(message.position, membership) &&
        isGroupChatMessageVisible(message, membership.playerId, invisible),
    );
  }

  /** Non-lus du membre dans ce groupe (`isUnreadGroupChatMessage`). */
  private unreadCount(groupId: string, membership: GroupChatMembership, invisible: ReadonlySet<string>): number {
    return (this.messages.get(groupId) ?? []).filter((message) =>
      isUnreadGroupChatMessage(message, membership, invisible),
    ).length;
  }

  /** Détail vu par un membre : lui en tête, puis les membres visibles par pseudo et identifiant. */
  private details(group: GroupChat, readerId: string, invisible: ReadonlySet<string>): GroupChatDetails {
    const players = this.playersById();
    const members = this.visibleMembers(group.id, readerId, invisible).flatMap((member) => {
      const player = players.get(member.playerId);
      if (!player) return [];
      return [{ player: toPublicPlayer(player), joinedAt: new Date(member.joinedAt), isMe: member.playerId === readerId }];
    });
    members.sort((a, b) => Number(b.isMe) - Number(a.isMe) || compareGroupChatPlayers(a.player, b.player));
    return { id: group.id, name: group.name, createdAt: new Date(group.createdAt), members };
  }

  private groupChatPlayer(players: ReadonlyMap<string, Player>, playerId: string): GroupChatPlayer {
    const player = players.get(playerId);
    if (!player) throw new Error(`Joueur de discussion de groupe introuvable : ${playerId}`);
    return {
      id: player.id,
      username: player.username,
      avatarUrl: avatarPath(player.id, player.avatarUpdatedAt),
      equippedFrame: player.equippedFrame ?? null,
    };
  }

  private toMessage(players: ReadonlyMap<string, Player>, message: StoredGroupChatMessage): GroupChatMessage {
    return toGroupChatMessage({
      id: message.id,
      type: message.type,
      sender: this.groupChatPlayer(players, message.senderId),
      target: message.targetId === null ? null : this.groupChatPlayer(players, message.targetId),
      body: message.body,
      createdAt: new Date(message.createdAt),
    });
  }
}
