import { describe, expect, it } from 'vitest';
import type { MessageSignal } from '../../core/ports/messageEvents.js';
import { InMemoryMessageEventBus } from './inMemoryMessageEventBus.js';

const PLAYER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const SIGNAL: MessageSignal = { type: 'conversation', peerId: OTHER };

describe('bus des signaux de la messagerie en mémoire', () => {
  it('remet un signal à chaque flux du joueur visé, et à lui seul', () => {
    const bus = new InMemoryMessageEventBus();
    const phone: MessageSignal[] = [];
    const tablet: MessageSignal[] = [];
    const other: MessageSignal[] = [];
    bus.subscribe(PLAYER, (signal) => phone.push(signal));
    bus.subscribe(PLAYER, (signal) => tablet.push(signal));
    bus.subscribe(OTHER, (signal) => other.push(signal));

    bus.publish([PLAYER], SIGNAL);

    expect(phone).toEqual([SIGNAL]);
    expect(tablet).toEqual([SIGNAL]);
    expect(other).toEqual([]);
    expect(bus.subscriberCount(PLAYER)).toBe(2);
  });

  it('ne remet qu’une fois un signal à un joueur cité deux fois', () => {
    const bus = new InMemoryMessageEventBus();
    const received: MessageSignal[] = [];
    bus.subscribe(PLAYER, (signal) => received.push(signal));

    bus.publish([PLAYER, PLAYER], { type: 'groups' });

    expect(received).toEqual([{ type: 'groups' }]);
  });

  it('désabonne un seul flux, de façon idempotente, et oublie le joueur sans flux', () => {
    const bus = new InMemoryMessageEventBus();
    const first: MessageSignal[] = [];
    const second: MessageSignal[] = [];
    const listener = (signal: MessageSignal) => first.push(signal);
    // Le même abonné inscrit deux fois compte pour deux flux.
    const unsubscribeFirst = bus.subscribe(PLAYER, listener);
    const unsubscribeTwin = bus.subscribe(PLAYER, listener);
    const unsubscribeSecond = bus.subscribe(PLAYER, (signal) => second.push(signal));

    unsubscribeFirst();
    unsubscribeFirst();
    bus.publish([PLAYER], SIGNAL);
    expect(first).toEqual([SIGNAL]);
    expect(second).toEqual([SIGNAL]);

    unsubscribeTwin();
    unsubscribeSecond();
    bus.publish([PLAYER], SIGNAL);
    expect(first).toEqual([SIGNAL]);
    expect(second).toEqual([SIGNAL]);
    expect(bus.subscriberCount(PLAYER)).toBe(0);
  });

  it('isole l’erreur d’un abonné : les autres reçoivent le signal et l’erreur est journalisée', () => {
    const errors: unknown[] = [];
    const bus = new InMemoryMessageEventBus((_message, error) => errors.push(error));
    const received: MessageSignal[] = [];
    const failure = new Error('flux fermé');
    bus.subscribe(PLAYER, () => {
      throw failure;
    });
    bus.subscribe(PLAYER, (signal) => received.push(signal));

    expect(() => bus.publish([PLAYER], SIGNAL)).not.toThrow();

    expect(received).toEqual([SIGNAL]);
    expect(errors).toEqual([failure]);
  });

  it('laisse un abonné se désabonner pendant la remise sans priver les suivants', () => {
    const bus = new InMemoryMessageEventBus();
    const received: string[] = [];
    const unsubscribe = bus.subscribe(PLAYER, () => {
      received.push('premier');
      unsubscribe();
    });
    bus.subscribe(PLAYER, () => received.push('second'));

    bus.publish([PLAYER], SIGNAL);
    bus.publish([PLAYER], SIGNAL);

    expect(received).toEqual(['premier', 'second', 'second']);
  });
});
