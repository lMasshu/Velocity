import { describe, expect, it } from 'vitest';
import type { GroupChatMessage, GroupChatPlayer } from '../entities/groupChat.js';
import {
  GROUP_CHAT_MAX_ADDITIONS,
  GROUP_CHAT_MAX_GROUPS_PER_PLAYER,
  GROUP_CHAT_MAX_INITIAL_FRIENDS,
  GROUP_CHAT_MAX_MEMBERS,
  GROUP_CHAT_MESSAGE_MAX_LENGTH,
  GROUP_CHAT_MESSAGE_MIN_LENGTH,
  GROUP_CHAT_MIN_ADDITIONS,
  GROUP_CHAT_MIN_INITIAL_FRIENDS,
  GROUP_CHAT_NAME_MAX_LENGTH,
  GROUP_CHAT_NAME_MIN_LENGTH,
  GROUP_CHAT_PAGE_DEFAULT_LIMIT,
  GROUP_CHAT_PAGE_MAX_LIMIT,
  GROUP_CHAT_PAGE_MIN_LIMIT,
  GROUP_CHAT_PREVIEW_LENGTH,
  GROUP_CHAT_PREVIEW_MEMBERS,
  advanceGroupChatReadPosition,
  compareGroupChatPlayers,
  exceedsGroupChatCapacity,
  groupChatActivityPosition,
  groupChatPreview,
  hasDistinctPlayerIds,
  hasReachedGroupChatLimit,
  isGroupChatMessageVisible,
  isGroupChatQuotedVisible,
  isInGroupChatHistory,
  isSameGroupChatCreation,
  isUnreadGroupChatMessage,
  isValidGroupChatAddition,
  isValidGroupChatReplyTarget,
  isValidGroupChatCreationSelection,
  isValidGroupChatMessageText,
  isValidGroupChatName,
  normalizeGroupChatMessageText,
  normalizeGroupChatName,
  toGroupChatMessage,
  toGroupChatPreview,
  toGroupChatReply,
} from './groupChatRules.js';

// Caractères construits par leur code : aucune séquence d'échappement dans ce fichier.
const EMOJI = String.fromCodePoint(0x1f3c3); // coureur : deux unités UTF-16, un caractère
const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const CR = String.fromCharCode(13);
const DEL = String.fromCharCode(0x7f);
const NEL = String.fromCharCode(0x85); // contrôle C1
const NBSP = String.fromCharCode(0xa0);
const LONE_HIGH_SURROGATE = String.fromCharCode(0xd83c);
const LONE_SURROGATE = /\p{Cs}/u;

const LEA = '1c9e8f2a-6b3d-4c1e-9f7a-2d5b8e0c3a71';
const HUGO = '5a7b9c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d';
const ZOE = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
const SAM = 'e4f5a6b7-c8d9-4e0f-a1b2-c3d4e5f6a7b8';
const MAX = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';

const characterCount = (text: string) => Array.from(text).length;
const ids = (count: number) =>
  Array.from({ length: count }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`);

function player(id: string, username: string): GroupChatPlayer {
  return { id, username, avatarUrl: null, equippedFrame: null };
}

describe('bornes des discussions de groupe', () => {
  it('reprend les limites décidées', () => {
    expect(GROUP_CHAT_MAX_MEMBERS).toBe(25);
    expect([GROUP_CHAT_MIN_INITIAL_FRIENDS, GROUP_CHAT_MAX_INITIAL_FRIENDS]).toEqual([2, 24]);
    expect([GROUP_CHAT_MIN_ADDITIONS, GROUP_CHAT_MAX_ADDITIONS]).toEqual([1, 24]);
    expect(GROUP_CHAT_MAX_GROUPS_PER_PLAYER).toBe(100);
    expect([GROUP_CHAT_NAME_MIN_LENGTH, GROUP_CHAT_NAME_MAX_LENGTH]).toEqual([1, 60]);
    expect([GROUP_CHAT_MESSAGE_MIN_LENGTH, GROUP_CHAT_MESSAGE_MAX_LENGTH]).toEqual([1, 2000]);
    expect(GROUP_CHAT_PREVIEW_LENGTH).toBe(160);
    expect(GROUP_CHAT_PREVIEW_MEMBERS).toBe(3);
    expect([GROUP_CHAT_PAGE_MIN_LIMIT, GROUP_CHAT_PAGE_DEFAULT_LIMIT, GROUP_CHAT_PAGE_MAX_LIMIT]).toEqual([
      1, 30, 50,
    ]);
  });

  it('remplit un groupe avec le créateur et le maximum d’amis choisis', () => {
    expect(GROUP_CHAT_MAX_INITIAL_FRIENDS + 1).toBe(GROUP_CHAT_MAX_MEMBERS);
    expect(exceedsGroupChatCapacity(1, GROUP_CHAT_MAX_INITIAL_FRIENDS)).toBe(false);
  });
});

describe('nom du groupe', () => {
  it('accepte 1 à 60 caractères après trim', () => {
    expect(normalizeGroupChatName('  Sortie du dimanche  ')).toBe('Sortie du dimanche');
    expect(normalizeGroupChatName('x')).toBe('x');
    expect(normalizeGroupChatName('x'.repeat(60))).toBe('x'.repeat(60));
    expect(normalizeGroupChatName('x'.repeat(61))).toBeNull();
  });

  it('refuse un nom vide une fois les espaces retirés', () => {
    expect(normalizeGroupChatName('')).toBeNull();
    expect(normalizeGroupChatName('   ')).toBeNull();
    expect(normalizeGroupChatName(`${NBSP}${NBSP}`)).toBeNull();
    expect(normalizeGroupChatName('\n')).toBeNull();
  });

  it('retire aussi les espaces insécables de bord', () => {
    expect(normalizeGroupChatName(`${NBSP}Sortie${NBSP}`)).toBe('Sortie');
  });

  it('compte les caractères comme char_length de PostgreSQL', () => {
    // 60 émoticônes font 120 unités UTF-16 mais 60 caractères.
    expect(normalizeGroupChatName(EMOJI.repeat(60))).toBe(EMOJI.repeat(60));
    expect(normalizeGroupChatName(EMOJI.repeat(61))).toBeNull();
    expect(normalizeGroupChatName(`${'x'.repeat(59)}${EMOJI}`)).toBe(`${'x'.repeat(59)}${EMOJI}`);
  });

  it('refuse tout caractère de contrôle, saut de ligne compris', () => {
    expect(normalizeGroupChatName('Sortie\ndu dimanche')).toBeNull();
    for (const control of [TAB, CR, NUL, DEL, NEL]) {
      expect(normalizeGroupChatName(`Sortie${control}dimanche`)).toBeNull();
    }
  });

  it('refuse une demi-paire de substitution isolée', () => {
    expect(normalizeGroupChatName(`Sortie ${LONE_HIGH_SURROGATE}`)).toBeNull();
  });

  it('exige un nom déjà normalisé', () => {
    expect(isValidGroupChatName('Sortie')).toBe(true);
    expect(isValidGroupChatName(' Sortie')).toBe(false);
    expect(isValidGroupChatName('Sortie ')).toBe(false);
  });
});

describe('texte d’un message', () => {
  it('accepte 1 à 2 000 caractères après trim', () => {
    expect(normalizeGroupChatMessageText('  Salut  ')).toBe('Salut');
    expect(normalizeGroupChatMessageText('a')).toBe('a');
    expect(normalizeGroupChatMessageText('a'.repeat(2000))).toBe('a'.repeat(2000));
    expect(normalizeGroupChatMessageText('a'.repeat(2001))).toBeNull();
  });

  it('refuse un message vide ou fait seulement d’espaces et de sauts de ligne', () => {
    expect(normalizeGroupChatMessageText('')).toBeNull();
    expect(normalizeGroupChatMessageText('   ')).toBeNull();
    expect(normalizeGroupChatMessageText('\n\n')).toBeNull();
  });

  it('compte une émoticône pour un caractère', () => {
    expect(normalizeGroupChatMessageText(EMOJI.repeat(2000))).toBe(EMOJI.repeat(2000));
    expect(normalizeGroupChatMessageText(EMOJI.repeat(2001))).toBeNull();
  });

  it('garde les sauts de ligne internes et retire ceux de bord', () => {
    expect(normalizeGroupChatMessageText('ligne 1\nligne 2')).toBe('ligne 1\nligne 2');
    expect(normalizeGroupChatMessageText('\nSalut\n\n')).toBe('Salut');
  });

  it('refuse les autres caractères de contrôle', () => {
    for (const control of [TAB, CR, NUL, DEL, NEL]) {
      expect(normalizeGroupChatMessageText(`Salut${control}toi`)).toBeNull();
    }
    expect(normalizeGroupChatMessageText(`ligne 1${CR}\nligne 2`)).toBeNull();
  });

  it('refuse une demi-paire de substitution isolée', () => {
    expect(normalizeGroupChatMessageText(`Salut ${LONE_HIGH_SURROGATE}`)).toBeNull();
  });

  it('exige un texte déjà normalisé', () => {
    expect(isValidGroupChatMessageText('Salut')).toBe(true);
    expect(isValidGroupChatMessageText('Salut\n')).toBe(false);
  });
});

describe('aperçu du dernier message', () => {
  it('laisse intact un texte de 160 caractères au plus', () => {
    expect(groupChatPreview('Rendez-vous devant la mairie.')).toBe('Rendez-vous devant la mairie.');
    expect(groupChatPreview('a'.repeat(160))).toBe('a'.repeat(160));
    expect(groupChatPreview('ligne 1\nligne 2')).toBe('ligne 1\nligne 2');
  });

  it('garde les 160 premiers caractères, sans signe de troncature', () => {
    expect(groupChatPreview(`${'a'.repeat(160)}b`)).toBe('a'.repeat(160));
  });

  it('ne coupe jamais une émoticône en deux', () => {
    const text = `${'a'.repeat(159)}${EMOJI}b`;
    const preview = groupChatPreview(text);

    expect(preview).toBe(`${'a'.repeat(159)}${EMOJI}`);
    expect(characterCount(preview)).toBe(160);
    expect(LONE_SURROGATE.test(preview)).toBe(false);
    // Une coupe en unités UTF-16 aurait laissé une demi-paire.
    expect(LONE_SURROGATE.test(text.slice(0, 160))).toBe(true);
  });

  it('retire les espaces et sauts de ligne laissés à la fin par la coupe', () => {
    expect(groupChatPreview(`${'a'.repeat(158)}  ${'b'.repeat(10)}`)).toBe('a'.repeat(158));
    expect(groupChatPreview(`${'a'.repeat(159)}\n${'b'.repeat(10)}`)).toBe('a'.repeat(159));
  });

  it('donne le même résultat après LEFT(body, 160) de PostgreSQL', () => {
    const text = `${EMOJI.repeat(100)} ${'mot '.repeat(40)}`.trim();
    const left160 = Array.from(text).slice(0, 160).join('');

    expect(groupChatPreview(left160)).toBe(groupChatPreview(text));
    expect(groupChatPreview(groupChatPreview(text))).toBe(groupChatPreview(text));
  });
});

describe('forme des messages', () => {
  const lea = player(LEA, 'Lea');
  const max = player(MAX, 'Max');
  const createdAt = new Date('2026-12-06T08:12:31.402Z');
  // Ni modifié, ni supprimé, ni réponse : seul cas possible pour un événement.
  const base = {
    id: '8e2f4a6c-1b3d-4f5e-a7c9-0d2b4f6a8c1e',
    sender: lea,
    createdAt,
    editedAt: null,
    deleted: false,
    replyTo: null,
  };

  it('met le texte d’un message dans text, sans cible', () => {
    expect(toGroupChatMessage({ ...base, type: 'text', body: 'Salut', target: null })).toEqual({
      ...base,
      type: 'text',
      text: 'Salut',
      target: null,
    });
  });

  it('met le nom dans text pour une création ou un renommage', () => {
    for (const type of ['created', 'renamed'] as const) {
      expect(toGroupChatMessage({ ...base, type, body: 'Sortie du dimanche', target: null })).toEqual({
        ...base,
        type,
        text: 'Sortie du dimanche',
        target: null,
      });
    }
  });

  it('accepte une création sans nom, jamais un renommage sans nom', () => {
    expect(toGroupChatMessage({ ...base, type: 'created', body: null, target: null })).toEqual({
      ...base,
      type: 'created',
      text: null,
      target: null,
    });
    expect(() => toGroupChatMessage({ ...base, type: 'renamed', body: null, target: null })).toThrow();
  });

  it('met le joueur ajouté dans target, sans texte', () => {
    expect(toGroupChatMessage({ ...base, type: 'member_added', body: null, target: max })).toEqual({
      ...base,
      type: 'member_added',
      text: null,
      target: max,
    });
  });

  it('ne donne ni texte ni cible à un départ', () => {
    expect(toGroupChatMessage({ ...base, type: 'member_left', body: null, target: null })).toEqual({
      ...base,
      type: 'member_left',
      text: null,
      target: null,
    });
  });

  it('refuse une combinaison que les contraintes SQL excluent', () => {
    expect(() => toGroupChatMessage({ ...base, type: 'text', body: null, target: null })).toThrow();
    expect(() => toGroupChatMessage({ ...base, type: 'created', body: 'Nom', target: max })).toThrow();
    expect(() => toGroupChatMessage({ ...base, type: 'member_added', body: null, target: null })).toThrow();
    expect(() => toGroupChatMessage({ ...base, type: 'member_left', body: 'Au revoir', target: null })).toThrow();
  });

  it('garde l’heure de modification et le message cité d’un message texte', () => {
    const editedAt = new Date('2026-12-06T08:20:00.000Z');
    const replyTo = { id: '9a1c3e5f-7b9d-4f1a-8c3e-5a7c9e1f3b5d', sender: max, text: 'Je serai là.', state: 'visible' as const };

    expect(toGroupChatMessage({ ...base, type: 'text', body: 'Salut', target: null, editedAt, replyTo })).toEqual({
      ...base,
      type: 'text',
      text: 'Salut',
      target: null,
      editedAt,
      replyTo,
    });
  });

  it('remplace le texte d’un message supprimé, sans heure de modification ni message cité', () => {
    const deleted = { ...base, type: 'text' as const, body: null, target: null, deleted: true };

    expect(toGroupChatMessage({ ...deleted, editedAt: new Date() })).toEqual({
      ...base,
      type: 'text',
      text: 'Message supprimé',
      target: null,
      deleted: true,
    });
    // Un texte resté, ou un message cité, contredirait les contraintes SQL.
    expect(() => toGroupChatMessage({ ...deleted, body: 'Salut' })).toThrow();
    expect(() =>
      toGroupChatMessage({ ...deleted, replyTo: { id: LEA, sender: null, text: null, state: 'unavailable' } }),
    ).toThrow();
  });

  it('refuse qu’un événement soit modifié, supprimé ou réponde à un message', () => {
    const event = { ...base, type: 'member_left' as const, body: null, target: null };
    expect(() => toGroupChatMessage({ ...event, deleted: true })).toThrow();
    expect(() => toGroupChatMessage({ ...event, editedAt: createdAt })).toThrow();
    expect(() =>
      toGroupChatMessage({ ...event, replyTo: { id: LEA, sender: null, text: null, state: 'unavailable' } }),
    ).toThrow();
  });

  it('réduit le texte du dernier message à l’aperçu, sans toucher aux événements sans texte', () => {
    const long = toGroupChatMessage({ ...base, type: 'text', body: 'a'.repeat(300), target: null });
    const added: GroupChatMessage = toGroupChatMessage({ ...base, type: 'member_added', body: null, target: max });

    expect(toGroupChatPreview(long)).toEqual({ ...long, text: 'a'.repeat(160) });
    expect(toGroupChatPreview(added)).toBe(added);
  });
});

describe('visibilité par lecteur', () => {
  const invisible = new Set([ZOE, SAM]);

  it('montre un message dont ni l’auteur ni la cible ne sont masqués', () => {
    expect(isGroupChatMessageVisible({ senderId: LEA, targetId: null }, HUGO, invisible)).toBe(true);
    expect(isGroupChatMessageVisible({ senderId: LEA, targetId: MAX }, HUGO, invisible)).toBe(true);
  });

  it('masque un message dont l’auteur est masqué', () => {
    expect(isGroupChatMessageVisible({ senderId: ZOE, targetId: null }, HUGO, invisible)).toBe(false);
  });

  it('masque l’ajout d’un joueur masqué, même fait par un membre visible', () => {
    expect(isGroupChatMessageVisible({ senderId: LEA, targetId: SAM }, HUGO, invisible)).toBe(false);
  });

  it('laisse toujours au lecteur ce qui vient de lui', () => {
    const withReader = new Set([HUGO]);
    expect(isGroupChatMessageVisible({ senderId: HUGO, targetId: null }, HUGO, withReader)).toBe(true);
    expect(isGroupChatMessageVisible({ senderId: LEA, targetId: HUGO }, HUGO, withReader)).toBe(true);
  });
});

describe('historique et non-lus', () => {
  const membership = { playerId: HUGO, joinedPosition: 10, lastReadPosition: 20 };
  const noOne = new Set<string>();
  const text = (position: number, senderId = LEA) =>
    ({ position, type: 'text', senderId, targetId: null, deletedAt: null }) as const;

  it('commence l’historique à l’arrivée du membre, son événement compris', () => {
    expect(isInGroupChatHistory(9, membership)).toBe(false);
    expect(isInGroupChatHistory(10, membership)).toBe(true);
    expect(isInGroupChatHistory(11, membership)).toBe(true);
  });

  it('compte un message d’un autre membre après le filigrane et l’arrivée', () => {
    expect(isUnreadGroupChatMessage(text(21), membership, noOne)).toBe(true);
  });

  it('ne compte pas un message déjà lu', () => {
    expect(isUnreadGroupChatMessage(text(20), membership, noOne)).toBe(false);
    expect(isUnreadGroupChatMessage(text(15), membership, noOne)).toBe(false);
  });

  it('ne compte rien d’antérieur à l’arrivée, même au-dessus d’un ancien filigrane', () => {
    // Réajouté à la position 30 : son ancien filigrane (20) ne rend pas les messages 21 à 30 non lus.
    const readded = { playerId: HUGO, joinedPosition: 30, lastReadPosition: 20 };
    expect(isUnreadGroupChatMessage(text(25), readded, noOne)).toBe(false);
    expect(isUnreadGroupChatMessage(text(30), readded, noOne)).toBe(false);
    expect(isUnreadGroupChatMessage(text(31), readded, noOne)).toBe(true);
  });

  it('ne compte ni ses propres messages ni les événements système', () => {
    expect(isUnreadGroupChatMessage(text(21, HUGO), membership, noOne)).toBe(false);
    for (const type of ['created', 'member_added', 'member_left', 'renamed'] as const) {
      const event = { position: 21, type, senderId: LEA, targetId: null, deletedAt: null };
      expect(isUnreadGroupChatMessage(event, membership, noOne)).toBe(false);
    }
  });

  it('ne compte pas le message d’un joueur masqué', () => {
    expect(isUnreadGroupChatMessage(text(21, ZOE), membership, new Set([ZOE]))).toBe(false);
  });

  it('ne compte plus un message supprimé avant d’être lu', () => {
    expect(isUnreadGroupChatMessage({ ...text(21), deletedAt: new Date() }, membership, noOne)).toBe(false);
  });

  it('fait avancer le filigrane sans jamais le faire reculer', () => {
    expect(advanceGroupChatReadPosition(20, 25)).toBe(25);
    expect(advanceGroupChatReadPosition(20, 12)).toBe(20);
    expect(advanceGroupChatReadPosition(20, 20)).toBe(20);
  });

  it('classe un groupe par son dernier message visible, sinon par l’arrivée du lecteur', () => {
    expect(groupChatActivityPosition(42, 10)).toBe(42);
    expect(groupChatActivityPosition(null, 10)).toBe(10);
  });
});

describe('réponses', () => {
  const membership = { groupId: 'groupe', playerId: HUGO, joinedPosition: 10 };
  const quoted = { groupId: 'groupe', type: 'text', deletedAt: null, position: 12, senderId: LEA, targetId: null } as const;
  const noOne = new Set<string>();
  const lea = player(LEA, 'Lea');

  it('accepte un message texte non supprimé du groupe, de son historique et d’un joueur visible', () => {
    expect(isValidGroupChatReplyTarget(quoted, membership, noOne)).toBe(true);
    // Le lecteur voit toujours ses propres messages, même s'il figure parmi les joueurs masqués.
    expect(isValidGroupChatReplyTarget({ ...quoted, senderId: HUGO }, membership, new Set([HUGO]))).toBe(true);
  });

  it('refuse un autre groupe, un événement, un message supprimé ou antérieur à l’arrivée', () => {
    expect(isValidGroupChatReplyTarget({ ...quoted, groupId: 'autre' }, membership, noOne)).toBe(false);
    expect(isValidGroupChatReplyTarget({ ...quoted, type: 'renamed' }, membership, noOne)).toBe(false);
    expect(isValidGroupChatReplyTarget({ ...quoted, deletedAt: new Date() }, membership, noOne)).toBe(false);
    expect(isValidGroupChatReplyTarget({ ...quoted, position: 9 }, membership, noOne)).toBe(false);
  });

  it('refuse le message d’un joueur bloqué ou sanctionné', () => {
    expect(isValidGroupChatReplyTarget(quoted, membership, new Set([LEA]))).toBe(false);
  });

  it('juge le message cité avec les filtres de la lecture', () => {
    expect(isGroupChatQuotedVisible(quoted, membership, noOne)).toBe(true);
    expect(isGroupChatQuotedVisible({ ...quoted, position: 9 }, membership, noOne)).toBe(false);
    expect(isGroupChatQuotedVisible(quoted, membership, new Set([LEA]))).toBe(false);
  });

  it('montre un message cité visible avec son auteur et ses 160 premiers caractères', () => {
    const body = EMOJI.repeat(200);
    expect(toGroupChatReply({ id: LEA, sender: lea, body, deleted: false, visible: true })).toEqual({
      id: LEA,
      sender: lea,
      text: EMOJI.repeat(160),
      state: 'visible',
    });
  });

  it('garde l’auteur d’un message cité supprimé, sans texte', () => {
    expect(toGroupChatReply({ id: LEA, sender: lea, body: null, deleted: true, visible: true })).toEqual({
      id: LEA,
      sender: lea,
      text: null,
      state: 'deleted',
    });
  });

  it('ne renvoie ni auteur ni texte d’un message cité indisponible, même lu par erreur', () => {
    expect(toGroupChatReply({ id: LEA, sender: lea, body: 'Secret', deleted: false, visible: false })).toEqual({
      id: LEA,
      sender: null,
      text: null,
      state: 'unavailable',
    });
  });

  it('ne cite rien sans message cité', () => {
    expect(toGroupChatReply(null)).toBeNull();
  });
});

describe('capacité et plafond', () => {
  it('refuse un ajout au-delà de 25 membres', () => {
    expect(exceedsGroupChatCapacity(24, 1)).toBe(false);
    expect(exceedsGroupChatCapacity(25, 0)).toBe(false);
    expect(exceedsGroupChatCapacity(25, 1)).toBe(true);
    expect(exceedsGroupChatCapacity(2, 24)).toBe(true);
  });

  it('bloque un joueur qui appartient déjà à 100 groupes', () => {
    expect(hasReachedGroupChatLimit(99)).toBe(false);
    expect(hasReachedGroupChatLimit(100)).toBe(true);
  });
});

describe('choix des joueurs', () => {
  it('accepte de 2 à 24 amis distincts à la création', () => {
    expect(isValidGroupChatCreationSelection(ids(1), LEA)).toBe(false);
    expect(isValidGroupChatCreationSelection(ids(2), LEA)).toBe(true);
    expect(isValidGroupChatCreationSelection(ids(24), LEA)).toBe(true);
    expect(isValidGroupChatCreationSelection(ids(25), LEA)).toBe(false);
  });

  it('accepte de 1 à 24 joueurs distincts à l’ajout', () => {
    expect(isValidGroupChatAddition([], LEA)).toBe(false);
    expect(isValidGroupChatAddition(ids(1), LEA)).toBe(true);
    expect(isValidGroupChatAddition(ids(24), LEA)).toBe(true);
    expect(isValidGroupChatAddition(ids(25), LEA)).toBe(false);
  });

  it('refuse un doublon, casse ignorée', () => {
    expect(hasDistinctPlayerIds([HUGO, ZOE])).toBe(true);
    expect(hasDistinctPlayerIds([HUGO, HUGO.toUpperCase()])).toBe(false);
    expect(isValidGroupChatCreationSelection([HUGO, ZOE, HUGO.toUpperCase()], LEA)).toBe(false);
    expect(isValidGroupChatAddition([MAX, MAX], LEA)).toBe(false);
  });

  it('refuse son propre identifiant, casse ignorée', () => {
    expect(isValidGroupChatCreationSelection([HUGO, LEA.toUpperCase()], LEA)).toBe(false);
    expect(isValidGroupChatAddition([LEA], LEA)).toBe(false);
  });
});

describe('réessai de création', () => {
  const request = { creatorId: LEA, name: 'Sortie du dimanche', memberIds: [HUGO, ZOE, SAM] };

  it('reconnaît le même nom et les mêmes membres, ordre et casse ignorés', () => {
    expect(
      isSameGroupChatCreation(request, { name: 'Sortie du dimanche', memberIds: [SAM.toUpperCase(), LEA, ZOE, HUGO] }),
    ).toBe(true);
  });

  it('compare un groupe créé sans nom à une création sans nom seulement', () => {
    const nameless = { ...request, name: null };
    expect(isSameGroupChatCreation(nameless, { name: null, memberIds: [LEA, HUGO, ZOE, SAM] })).toBe(true);
    expect(isSameGroupChatCreation(nameless, { name: 'Sortie du dimanche', memberIds: [LEA, HUGO, ZOE, SAM] })).toBe(
      false,
    );
    expect(isSameGroupChatCreation(request, { name: null, memberIds: [LEA, HUGO, ZOE, SAM] })).toBe(false);
  });

  it('refuse un autre nom, même à la casse près', () => {
    expect(isSameGroupChatCreation(request, { name: 'sortie du dimanche', memberIds: [LEA, HUGO, ZOE, SAM] })).toBe(
      false,
    );
  });

  it('refuse un membre en plus ou en moins', () => {
    expect(isSameGroupChatCreation(request, { name: 'Sortie du dimanche', memberIds: [LEA, HUGO, ZOE] })).toBe(false);
    expect(
      isSameGroupChatCreation(request, { name: 'Sortie du dimanche', memberIds: [LEA, HUGO, ZOE, SAM, MAX] }),
    ).toBe(false);
  });

  it('refuse quand le créateur n’est plus membre', () => {
    expect(isSameGroupChatCreation(request, { name: 'Sortie du dimanche', memberIds: [HUGO, ZOE, SAM] })).toBe(false);
  });
});

describe('ordre des joueurs', () => {
  it('trie par pseudo sans tenir compte de la casse, puis par identifiant', () => {
    const players = [player(ZOE, 'zoe'), player(MAX, 'Max'), player(SAM, 'Lea'), player(LEA, 'Lea')];

    expect([...players].sort(compareGroupChatPlayers).map(({ id }) => id)).toEqual([LEA, SAM, MAX, ZOE]);
  });
});
