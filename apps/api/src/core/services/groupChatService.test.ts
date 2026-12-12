import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { GroupChatDetails, GroupChatMessage, GroupChatSummary } from '../entities/groupChat.js';
import type { PublicPlayer } from '../entities/player.js';
import type {
  GroupChatAddition,
  GroupChatAdditionRefusal,
  GroupChatCreationRefusal,
  GroupChatDeparture,
  GroupChatMessageDeletion,
  GroupChatMessageEdit,
  GroupChatMessageEditRefusal,
  GroupChatPageRequest,
  GroupChatReader,
  GroupChatReadMark,
  GroupChatRename,
  IGroupChatRepository,
  NewGroupChat,
  NewGroupChatMessage,
} from '../ports/groupChatRepository.js';
import { GROUP_CHAT_MAX_ADDITIONS, GROUP_CHAT_MAX_INITIAL_FRIENDS } from './groupChatRules.js';
import { GroupChatActionError, GroupChatService } from './groupChatService.js';

const NEWLINE = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const ME = randomUUID();
const HIDDEN = [randomUUID(), randomUUID()];
const [ANA, BEN] = [randomUUID(), randomUUID()];
const GROUP_ID = randomUUID();

const CREATION_REFUSALS: GroupChatCreationRefusal[] = [
  'creation-conflict',
  'player-not-found',
  'not-mutual-friend',
  'creator-group-limit',
  'member-group-limit',
];
const ADDITION_REFUSALS: GroupChatAdditionRefusal[] = [
  'group-not-found',
  'player-not-found',
  'not-mutual-friend',
  'group-full',
  'member-group-limit',
];
const INVALID_NAMES = ['', '   ', 'a'.repeat(61), `Sortie${NEWLINE}du dimanche`];

const randomIds = (count: number) => Array.from({ length: count }, () => randomUUID());

function groupDetails(): GroupChatDetails {
  return { id: GROUP_ID, name: 'Sortie du dimanche', createdAt: new Date('2026-12-06T08:00:00.000Z'), members: [] };
}

/** Message texte d'Ana, du plus récent (index 0) au plus ancien dans les listes du dépôt. */
function textMessage(text: string): GroupChatMessage {
  return {
    id: randomUUID(),
    type: 'text',
    sender: { id: ANA, username: 'Ana', avatarUrl: null, equippedFrame: null },
    target: null,
    text,
    createdAt: new Date('2026-12-06T08:00:00.000Z'),
    editedAt: null,
    deleted: false,
    replyTo: null,
  };
}

/** Heure fixe de l'horloge injectée dans le service. */
const NOW = new Date('2026-12-06T08:05:00.000Z');

/** Dépôt factice : enregistre chaque appel et renvoie la réponse préparée par le test. */
class RecordingGroupChatRepository implements IGroupChatRepository {
  readonly calls: [method: string, request: unknown][] = [];
  mutualFriends: PublicPlayer[] = [];
  summaries: GroupChatSummary[] = [];
  creation: GroupChatDetails | GroupChatCreationRefusal = groupDetails();
  found: GroupChatDetails | null = groupDetails();
  renaming: 'renamed' | 'unchanged' | 'group-not-found' = 'renamed';
  addition: 'added' | GroupChatAdditionRefusal = 'added';
  departure: 'left' | 'deleted' | 'group-not-found' = 'left';
  unread = 0;
  /** Messages du plus récent au plus ancien, comme les renvoie `listMessages`. */
  newestFirst: GroupChatMessage[] | null = [];
  sending: GroupChatMessage | 'group-not-found' | 'message-conflict' | 'reply-unavailable' = textMessage('Salut');
  editing: GroupChatMessage | GroupChatMessageEditRefusal = textMessage('Salut !');
  deletion: 'deleted' | 'group-not-found' | 'own-message-not-found' = 'deleted';
  marking: 'marked' | 'group-not-found' | 'message-not-found' = 'marked';

  async listMutualFriends(playerId: string, hiddenIds: readonly string[]): Promise<PublicPlayer[]> {
    this.calls.push(['listMutualFriends', { playerId, hiddenIds }]);
    return this.mutualFriends;
  }

  async listGroups(playerId: string, hiddenIds: readonly string[]): Promise<GroupChatSummary[]> {
    this.calls.push(['listGroups', { playerId, hiddenIds }]);
    return this.summaries;
  }

  async countUnread(playerId: string, hiddenIds: readonly string[]): Promise<number> {
    this.calls.push(['countUnread', { playerId, hiddenIds }]);
    return this.unread;
  }

  async create(request: NewGroupChat): Promise<GroupChatDetails | GroupChatCreationRefusal> {
    this.calls.push(['create', request]);
    return this.creation;
  }

  async findDetails(reader: GroupChatReader): Promise<GroupChatDetails | null> {
    this.calls.push(['findDetails', reader]);
    return this.found;
  }

  async rename(request: GroupChatRename): Promise<'renamed' | 'unchanged' | 'group-not-found'> {
    this.calls.push(['rename', request]);
    return this.renaming;
  }

  async addMembers(request: GroupChatAddition): Promise<'added' | GroupChatAdditionRefusal> {
    this.calls.push(['addMembers', request]);
    return this.addition;
  }

  async leave(request: GroupChatDeparture): Promise<'left' | 'deleted' | 'group-not-found'> {
    this.calls.push(['leave', request]);
    return this.departure;
  }

  async listMessages(request: GroupChatPageRequest): Promise<GroupChatMessage[] | null> {
    this.calls.push(['listMessages', request]);
    return this.newestFirst === null ? null : this.newestFirst.slice(0, request.limit);
  }

  async send(
    message: NewGroupChatMessage,
  ): Promise<GroupChatMessage | 'group-not-found' | 'message-conflict' | 'reply-unavailable'> {
    this.calls.push(['send', message]);
    return this.sending;
  }

  async editMessage(request: GroupChatMessageEdit): Promise<GroupChatMessage | GroupChatMessageEditRefusal> {
    this.calls.push(['editMessage', request]);
    return this.editing;
  }

  async deleteMessage(
    request: GroupChatMessageDeletion,
  ): Promise<'deleted' | 'group-not-found' | 'own-message-not-found'> {
    this.calls.push(['deleteMessage', request]);
    return this.deletion;
  }

  async markRead(request: GroupChatReadMark): Promise<'marked' | 'group-not-found' | 'message-not-found'> {
    this.calls.push(['markRead', request]);
    return this.marking;
  }

  async signalRecipients(groupId: string, authorId: string): Promise<string[]> {
    this.calls.push(['signalRecipients', { groupId, authorId }]);
    return [];
  }

  async typingRecipients(groupId: string, authorId: string): Promise<string[] | null> {
    this.calls.push(['typingRecipients', { groupId, authorId }]);
    return null;
  }
}

/** Refus levé par l'action, ou échec du test si elle réussit ou lève autre chose. */
async function refusalOf(action: Promise<unknown>): Promise<string> {
  const error = await action.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof GroupChatActionError)) throw new Error(`Refus attendu, reçu : ${String(error)}`);
  expect(error.name).toBe('GroupChatActionError');
  return error.refusal;
}

describe('GroupChatService', () => {
  let groups: RecordingGroupChatRepository;
  let hiddenReads: string[];
  let service: GroupChatService;

  beforeEach(() => {
    groups = new RecordingGroupChatRepository();
    hiddenReads = [];
    service = new GroupChatService(
      groups,
      {
        async hiddenPlayerIds(playerId: string) {
          hiddenReads.push(playerId);
          return HIDDEN;
        },
      },
      { now: () => NOW },
    );
  });

  it('transmet les joueurs masqués du lecteur aux amis réciproques et à la liste des groupes', async () => {
    expect(await service.mutualFriends(ME)).toBe(groups.mutualFriends);
    expect(await service.listGroups(ME)).toBe(groups.summaries);
    expect(hiddenReads).toEqual([ME, ME]);
    expect(groups.calls).toEqual([
      ['listMutualFriends', { playerId: ME, hiddenIds: HIDDEN }],
      ['listGroups', { playerId: ME, hiddenIds: HIDDEN }],
    ]);
  });

  describe('création', () => {
    it('transmet le nom normalisé, les amis choisis et les joueurs masqués du créateur', async () => {
      const clientGroupId = randomUUID();
      const created = await service.create(ME, { clientGroupId, name: '  Sortie du dimanche  ', memberIds: [BEN, ANA] });

      expect(created).toBe(groups.creation);
      expect(hiddenReads).toEqual([ME]);
      expect(groups.calls).toEqual([
        [
          'create',
          { creatorId: ME, clientGroupId, name: 'Sortie du dimanche', memberIds: [BEN, ANA], hiddenIds: HIDDEN },
        ],
      ]);
    });

    it('crée un groupe sans nom quand aucun nom n’est saisi', async () => {
      const clientGroupId = randomUUID();
      await service.create(ME, { clientGroupId, name: null, memberIds: [BEN, ANA] });

      expect(groups.calls).toEqual([
        ['create', { creatorId: ME, clientGroupId, name: null, memberIds: [BEN, ANA], hiddenIds: HIDDEN }],
      ]);
    });

    it('refuse un nom ou un choix d’amis invalide sans rien lire', async () => {
      const invalidCreations = [
        ...INVALID_NAMES.map((name) => ({ name, memberIds: [ANA, BEN] })),
        { name: 'Sortie', memberIds: [ANA] },
        { name: 'Sortie', memberIds: randomIds(GROUP_CHAT_MAX_INITIAL_FRIENDS + 1) },
        { name: 'Sortie', memberIds: [ANA, ANA.toUpperCase()] },
        { name: 'Sortie', memberIds: [ANA, ME] },
        { name: 'Sortie', memberIds: [ME.toUpperCase(), BEN] },
      ];
      for (const creation of invalidCreations) {
        expect(await refusalOf(service.create(ME, { clientGroupId: randomUUID(), ...creation }))).toBe(
          'invalid-creation',
        );
      }
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual([]);

      // Bornes comprises : 24 amis et un nom de 60 caractères.
      await service.create(ME, {
        clientGroupId: randomUUID(),
        name: 'a'.repeat(60),
        memberIds: randomIds(GROUP_CHAT_MAX_INITIAL_FRIENDS),
      });
      expect(groups.calls).toHaveLength(1);
    });

    it('lève chaque refus du dépôt tel quel', async () => {
      for (const refusal of CREATION_REFUSALS) {
        groups.creation = refusal;
        const action = service.create(ME, { clientGroupId: randomUUID(), name: 'Sortie', memberIds: [ANA, BEN] });
        expect(await refusalOf(action)).toBe(refusal);
      }
    });
  });

  describe('détail', () => {
    it('lit le groupe avec les joueurs masqués du lecteur, introuvable sinon', async () => {
      expect(await service.details(ME, GROUP_ID)).toBe(groups.found);
      groups.found = null;
      expect(await refusalOf(service.details(ME, GROUP_ID))).toBe('group-not-found');
      expect(groups.calls).toEqual([
        ['findDetails', { groupId: GROUP_ID, playerId: ME, hiddenIds: HIDDEN }],
        ['findDetails', { groupId: GROUP_ID, playerId: ME, hiddenIds: HIDDEN }],
      ]);
    });
  });

  describe('renommage', () => {
    it('transmet le nom normalisé ; le nom actuel ne lève rien', async () => {
      await service.rename(ME, GROUP_ID, '  Sortie du dimanche matin ');
      groups.renaming = 'unchanged';
      await expect(service.rename(ME, GROUP_ID, 'Sortie du dimanche matin')).resolves.toBeUndefined();
      groups.renaming = 'group-not-found';
      expect(await refusalOf(service.rename(ME, GROUP_ID, 'Pirate'))).toBe('group-not-found');

      // Le renommage ne dépend pas des joueurs masqués.
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual([
        ['rename', { groupId: GROUP_ID, playerId: ME, name: 'Sortie du dimanche matin' }],
        ['rename', { groupId: GROUP_ID, playerId: ME, name: 'Sortie du dimanche matin' }],
        ['rename', { groupId: GROUP_ID, playerId: ME, name: 'Pirate' }],
      ]);
    });

    it('refuse un nom invalide sans rien lire', async () => {
      for (const name of INVALID_NAMES) {
        expect(await refusalOf(service.rename(ME, GROUP_ID, name))).toBe('invalid-name');
      }
      expect(groups.calls).toEqual([]);
    });
  });

  describe('ajout', () => {
    it('transmet les joueurs choisis et les joueurs masqués de l’auteur', async () => {
      await service.addMembers(ME, GROUP_ID, [BEN, ANA]);
      expect(hiddenReads).toEqual([ME]);
      expect(groups.calls).toEqual([
        ['addMembers', { groupId: GROUP_ID, requesterId: ME, playerIds: [BEN, ANA], hiddenIds: HIDDEN }],
      ]);
    });

    it('refuse un choix invalide sans rien lire', async () => {
      const invalidSelections = [
        [],
        randomIds(GROUP_CHAT_MAX_ADDITIONS + 1),
        [ANA, ANA.toUpperCase()],
        [ME],
        [ANA, ME.toUpperCase()],
      ];
      for (const playerIds of invalidSelections) {
        expect(await refusalOf(service.addMembers(ME, GROUP_ID, playerIds))).toBe('invalid-addition');
      }
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual([]);

      await service.addMembers(ME, GROUP_ID, randomIds(GROUP_CHAT_MAX_ADDITIONS));
      expect(groups.calls).toHaveLength(1);
    });

    it('lève chaque refus du dépôt tel quel', async () => {
      for (const refusal of ADDITION_REFUSALS) {
        groups.addition = refusal;
        expect(await refusalOf(service.addMembers(ME, GROUP_ID, [ANA]))).toBe(refusal);
      }
    });
  });

  describe('départ', () => {
    it('accepte un départ et la suppression du groupe, introuvable sinon', async () => {
      await expect(service.leave(ME, GROUP_ID)).resolves.toBeUndefined();
      groups.departure = 'deleted';
      await expect(service.leave(ME, GROUP_ID)).resolves.toBeUndefined();
      groups.departure = 'group-not-found';
      expect(await refusalOf(service.leave(ME, GROUP_ID))).toBe('group-not-found');

      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual(Array.from({ length: 3 }, () => ['leave', { groupId: GROUP_ID, playerId: ME }]));
    });
  });

  describe('page de messages', () => {
    it('lit un message de plus que la page et la renvoie du plus ancien au plus récent', async () => {
      const [newest, middle, oldest] = [textMessage('Trois'), textMessage('Deux'), textMessage('Un')];
      groups.newestFirst = [newest, middle, oldest];
      const before = randomUUID();

      // Un message plus ancien reste : le plus ancien de la page devient le repère suivant.
      expect(await service.messages(ME, GROUP_ID, { before, limit: 2 })).toEqual({
        messages: [middle, newest],
        nextCursor: middle.id,
      });
      // Tout tient dans la page : pas de repère.
      expect(await service.messages(ME, GROUP_ID, { limit: 3 })).toEqual({
        messages: [oldest, middle, newest],
        nextCursor: null,
      });
      groups.newestFirst = [];
      expect(await service.messages(ME, GROUP_ID, { limit: 30 })).toEqual({ messages: [], nextCursor: null });

      expect(hiddenReads).toEqual([ME, ME, ME]);
      expect(groups.calls).toEqual([
        ['listMessages', { groupId: GROUP_ID, playerId: ME, hiddenIds: HIDDEN, before, limit: 3 }],
        ['listMessages', { groupId: GROUP_ID, playerId: ME, hiddenIds: HIDDEN, before: undefined, limit: 4 }],
        ['listMessages', { groupId: GROUP_ID, playerId: ME, hiddenIds: HIDDEN, before: undefined, limit: 31 }],
      ]);
    });

    it('refuse une taille hors de 1 à 50 sans rien lire, introuvable hors du groupe', async () => {
      for (const limit of [0, 51, 1.5, Number.NaN]) {
        expect(await refusalOf(service.messages(ME, GROUP_ID, { limit }))).toBe('invalid-page');
      }
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual([]);

      groups.newestFirst = null;
      expect(await refusalOf(service.messages(ME, GROUP_ID, { limit: 50 }))).toBe('group-not-found');
    });
  });

  describe('envoi', () => {
    it('transmet le texte normalisé et renvoie le message du dépôt', async () => {
      const clientMessageId = randomUUID();
      const sent = await service.send(ME, GROUP_ID, {
        clientMessageId,
        text: `${NEWLINE}  Rendez-vous${NEWLINE}devant la mairie  ${NEWLINE}`,
      });

      expect(sent).toBe(groups.sending);
      // L'envoi ne dépend pas des joueurs masqués : l'auteur voit toujours son message.
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual([
        [
          'send',
          { groupId: GROUP_ID, senderId: ME, clientMessageId, text: `Rendez-vous${NEWLINE}devant la mairie` },
        ],
      ]);
    });

    it('refuse un texte invalide sans rien écrire', async () => {
      for (const text of ['', `  ${NEWLINE} `, 'a'.repeat(2001), `a${TAB}b`]) {
        expect(await refusalOf(service.send(ME, GROUP_ID, { clientMessageId: randomUUID(), text }))).toBe(
          'invalid-message',
        );
      }
      expect(groups.calls).toEqual([]);
    });

    it('lève chaque refus du dépôt tel quel', async () => {
      for (const refusal of ['group-not-found', 'message-conflict', 'reply-unavailable'] as const) {
        groups.sending = refusal;
        const action = service.send(ME, GROUP_ID, { clientMessageId: randomUUID(), text: 'Salut' });
        expect(await refusalOf(action)).toBe(refusal);
      }
    });

    it('transmet le message cité avec les joueurs masqués de l’auteur, qui doit le voir', async () => {
      const clientMessageId = randomUUID();
      const replyToId = randomUUID();
      await service.send(ME, GROUP_ID, { clientMessageId, text: ' Oui ', replyToId });

      expect(hiddenReads).toEqual([ME]);
      expect(groups.calls).toEqual([
        ['send', { groupId: GROUP_ID, senderId: ME, clientMessageId, text: 'Oui', replyToId, hiddenIds: HIDDEN }],
      ]);
    });
  });

  describe('modification et suppression', () => {
    it('transmet le texte normalisé, l’heure du service et les joueurs masqués', async () => {
      const messageId = randomUUID();
      const edited = await service.editMessage(ME, GROUP_ID, messageId, `  Rendez-vous à 10 h${NEWLINE}`);

      expect(edited).toBe(groups.editing);
      expect(groups.calls).toEqual([
        [
          'editMessage',
          { groupId: GROUP_ID, playerId: ME, messageId, text: 'Rendez-vous à 10 h', now: NOW, hiddenIds: HIDDEN },
        ],
      ]);
    });

    it('refuse un texte invalide sans rien écrire', async () => {
      for (const text of ['', '   ', 'a'.repeat(2001), `a${TAB}b`]) {
        expect(await refusalOf(service.editMessage(ME, GROUP_ID, randomUUID(), text))).toBe('invalid-message');
      }
      expect(groups.calls).toEqual([]);
    });

    it('lève chaque refus de la modification tel quel', async () => {
      for (const refusal of ['group-not-found', 'own-message-not-found', 'message-deleted', 'edit-window-closed'] as const) {
        groups.editing = refusal;
        expect(await refusalOf(service.editMessage(ME, GROUP_ID, randomUUID(), 'Salut'))).toBe(refusal);
      }
    });

    it('supprime avec l’heure du service, et lève les refus du dépôt', async () => {
      const messageId = randomUUID();
      await expect(service.deleteMessage(ME, GROUP_ID, messageId)).resolves.toBeUndefined();
      expect(groups.calls).toEqual([['deleteMessage', { groupId: GROUP_ID, playerId: ME, messageId, now: NOW }]]);

      for (const refusal of ['group-not-found', 'own-message-not-found'] as const) {
        groups.deletion = refusal;
        expect(await refusalOf(service.deleteMessage(ME, GROUP_ID, messageId))).toBe(refusal);
      }
      expect(hiddenReads).toEqual([]);
    });
  });

  describe('repère de lecture et non-lus', () => {
    it('transmet le repère tel quel et lève les refus du dépôt', async () => {
      const through = randomUUID();
      await expect(service.markRead(ME, GROUP_ID, through)).resolves.toBeUndefined();
      for (const refusal of ['group-not-found', 'message-not-found'] as const) {
        groups.marking = refusal;
        expect(await refusalOf(service.markRead(ME, GROUP_ID, through))).toBe(refusal);
      }

      // Le repère est cherché sans filtre de visibilité : aucun joueur masqué à lire.
      expect(hiddenReads).toEqual([]);
      expect(groups.calls).toEqual(
        Array.from({ length: 3 }, () => ['markRead', { groupId: GROUP_ID, playerId: ME, through }]),
      );
    });

    it('compte les non-lus de tous ses groupes avec ses joueurs masqués', async () => {
      groups.unread = 7;
      expect(await service.unreadCount(ME)).toBe(7);
      expect(hiddenReads).toEqual([ME]);
      expect(groups.calls).toEqual([['countUnread', { playerId: ME, hiddenIds: HIDDEN }]]);
    });
  });
});
