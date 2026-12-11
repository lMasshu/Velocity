import { describe, expect, it } from 'vitest';
import type { IMessageEventBus, MessageSignal } from '../ports/messageEvents.js';
import { MessageSignals, readReceiptsShown } from './messageSignals.js';

const LEA = '11111111-1111-4111-8111-111111111111';
const HUGO = '22222222-2222-4222-8222-222222222222';
const GROUP = '33333333-3333-4333-8333-333333333333';

/** Bus factice : garde chaque publication. */
class RecordingBus implements IMessageEventBus {
  readonly published: [readonly string[], MessageSignal][] = [];

  publish(playerIds: readonly string[], signal: MessageSignal): void {
    this.published.push([playerIds, signal]);
  }

  subscribe(): () => void {
    return () => {};
  }
}

function setup(
  options: {
    recipients?: () => Promise<string[]>;
    typing?: () => Promise<string[] | null>;
    readReceipts?: () => Promise<boolean | null>;
  } = {},
) {
  const bus = new RecordingBus();
  const errors: string[] = [];
  const signals = new MessageSignals(
    bus,
    {
      signalRecipients: options.recipients ?? (async () => [LEA, HUGO]),
      typingRecipients: options.typing ?? (async () => [HUGO]),
    },
    {
      async findById(id: string) {
        const readReceipts = await (options.readReceipts ?? (async () => true))();
        if (readReceipts === null) return null;
        return {
          id,
          username: id,
          email: `${id}@example.com`,
          passwordHash: null,
          auth0Sub: null,
          level: 1,
          experience: 0,
          coachEnabled: false,
          coachGoal: { text: null, raceDate: null },
          createdAt: new Date(),
          readReceipts,
        };
      },
    },
    (message) => errors.push(message),
  );
  return { bus, errors, signals };
}

describe('MessageSignals', () => {
  it('« Vu » permis seulement si les deux joueurs l’ont actif (absent : actif)', () => {
    expect(readReceiptsShown({}, {})).toBe(true);
    expect(readReceiptsShown({ readReceipts: true }, { readReceipts: false })).toBe(false);
    expect(readReceiptsShown({ readReceipts: false }, { readReceipts: true })).toBe(false);
    expect(readReceiptsShown(null, { readReceipts: true })).toBe(false);
  });

  it('journalise sans rejeter quand les destinataires d’un groupe sont illisibles', async () => {
    const { bus, errors, signals } = setup({
      recipients: async () => {
        throw new Error('base indisponible');
      },
    });

    await expect(signals.groupChanged(GROUP, LEA)).resolves.toBeUndefined();
    await expect(signals.memberLeft(GROUP, LEA)).resolves.toBeUndefined();

    // Le partant est prévenu avant la lecture des destinataires.
    expect(bus.published).toEqual([[[LEA], { type: 'groups' }]]);
    expect(errors).toEqual([
      'Signal de messagerie en temps réel non envoyé (groupe)',
      'Signal de messagerie en temps réel non envoyé (départ du groupe)',
    ]);
  });

  it('prévient le lecteur même si les réglages « Vu » sont illisibles, jamais le pair', async () => {
    const { bus, errors, signals } = setup({
      readReceipts: async () => {
        throw new Error('base indisponible');
      },
    });

    await signals.conversationRead(HUGO, LEA);

    expect(bus.published).toEqual([[[HUGO], { type: 'conversation', peerId: LEA }]]);
    expect(errors).toHaveLength(1);
  });

  it('ne prévient pas le pair d’un joueur introuvable', async () => {
    const { bus, signals } = setup({ readReceipts: async () => null });

    await signals.conversationRead(HUGO, LEA);

    expect(bus.published).toEqual([[[HUGO], { type: 'conversation', peerId: LEA }]]);
  });

  it('isole une erreur du bus : la publication ne lève jamais', async () => {
    const errors: string[] = [];
    const failing = new MessageSignals(
      {
        publish() {
          throw new Error('flux en échec');
        },
        subscribe: () => () => {},
      },
      { signalRecipients: async () => [LEA], typingRecipients: async () => [HUGO] },
      { findById: async () => null },
      (message) => errors.push(message),
    );

    await expect(failing.groupTyping(GROUP, LEA)).resolves.toBe(true);
    await expect(failing.conversationChanged(LEA, HUGO)).resolves.toBeUndefined();
    expect(errors).toEqual([
      'Publication d’un signal de messagerie impossible',
      'Publication d’un signal de messagerie impossible',
      'Publication d’un signal de messagerie impossible',
    ]);
  });

  it('« en train d’écrire » en groupe : refusé hors du groupe, sinon aux destinataires du dépôt', async () => {
    const member = setup({ typing: async () => [HUGO] });
    expect(await member.signals.groupTyping(GROUP, LEA)).toBe(true);
    expect(member.bus.published).toEqual([[[HUGO], { type: 'typing', groupId: GROUP, playerId: LEA }]]);

    // Membre dont personne ne reçoit le signal (« Vu » coupé) : accepté, rien n'est publié.
    const silent = setup({ typing: async () => [] });
    expect(await silent.signals.groupTyping(GROUP, LEA)).toBe(true);
    expect(silent.bus.published).toEqual([]);

    const outsider = setup({ typing: async () => null });
    expect(await outsider.signals.groupTyping(GROUP, LEA)).toBe(false);
    expect(outsider.bus.published).toEqual([]);
  });

  it('« en train d’écrire » 1 à 1 : au pair seulement si le « Vu » est actif chez les deux', async () => {
    const shown = setup();
    await shown.signals.conversationTyping(LEA, HUGO);
    expect(shown.bus.published).toEqual([[[HUGO], { type: 'typing', peerId: LEA }]]);

    const hidden = setup({ readReceipts: async () => false });
    await hidden.signals.conversationTyping(LEA, HUGO);
    expect(hidden.bus.published).toEqual([]);
  });
});
