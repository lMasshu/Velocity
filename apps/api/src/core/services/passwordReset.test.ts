import { describe, expect, it, vi } from 'vitest';
import { InMemoryPlayerRepository } from '../../infrastructure/repositories/inMemory/inMemoryPlayerRepo.js';
import { InMemoryPasswordResetRepository } from '../../infrastructure/repositories/inMemory/inMemoryPasswordResetRepo.js';
import { hashPassword, verifyPassword } from './passwordHasher.js';
import {
  InvalidPasswordResetTokenError,
  PASSWORD_RESET_MAX_PER_WINDOW,
  PASSWORD_RESET_TTL_MS,
  PASSWORD_RESET_WINDOW_MS,
  PasswordResetService,
} from './passwordReset.js';

const NEW_PASSWORD = 'Nouveau-mot-2-passe!';

async function setup() {
  const players = new InMemoryPlayerRepository();
  const sendResetLink = vi.fn<(email: string, token: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  let now = new Date('2026-12-01T10:00:00Z');
  const service = new PasswordResetService(
    players,
    new InMemoryPasswordResetRepository(players),
    { sendResetLink },
    () => now,
  );
  const player = await players.create({
    email: 'lea@example.com',
    username: 'lea',
    passwordHash: await hashPassword('Ancien-mot-2-passe!'),
    auth0Sub: null,
  });
  const lastToken = () => sendResetLink.mock.calls.at(-1)?.[1] ?? '';
  return {
    players, service, sendResetLink, player, lastToken,
    advance: (ms: number) => { now = new Date(now.getTime() + ms); },
  };
}

describe('PasswordResetService', () => {
  it('envoie un lien à l’adresse du compte, quelle que soit la casse saisie', async () => {
    const { service, sendResetLink } = await setup();
    await service.request('  LEA@example.com ');
    expect(sendResetLink).toHaveBeenCalledExactlyOnceWith(
      'lea@example.com', expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    );
  });

  it('n’envoie rien pour une adresse inconnue, un compte Google seul ou sanctionné', async () => {
    const { service, sendResetLink, players } = await setup();
    await players.create({ email: 'google@example.com', username: 'g', passwordHash: null, auth0Sub: 'google-oauth2|1' });
    const suspended = await players.create({
      email: 'suspendu@example.com', username: 's', passwordHash: await hashPassword('x'), auth0Sub: null,
    });
    // Le dépôt mémoire n'expose pas la modération : la lecture renvoie le compte sanctionné.
    const findByEmail = players.findByEmail.bind(players);
    vi.spyOn(players, 'findByEmail').mockImplementation(async (email) => {
      const found = await findByEmail(email);
      return found?.id === suspended.id
        ? { ...found, accountStatus: 'suspended', suspendedUntil: null }
        : found;
    });
    await service.request('inconnu@example.com');
    await service.request('google@example.com');
    await service.request('suspendu@example.com');
    expect(sendResetLink).not.toHaveBeenCalled();
  });

  it('remplace le mot de passe, ferme les sessions et refuse un second usage', async () => {
    const { service, players, player, lastToken } = await setup();
    await service.request(player.email);
    const token = lastToken();
    await service.reset(token, NEW_PASSWORD);

    const updated = (await players.findById(player.id))!;
    expect(await verifyPassword(NEW_PASSWORD, updated.passwordHash!)).toBe(true);
    expect(await verifyPassword('Ancien-mot-2-passe!', updated.passwordHash!)).toBe(false);
    expect(updated.sessionVersion).toBe(1);
    await expect(service.reset(token, 'Encore-un-autre-1!')).rejects.toBeInstanceOf(
      InvalidPasswordResetTokenError,
    );
  });

  it('refuse un lien expiré, inconnu ou remplacé par un plus récent', async () => {
    const { service, player, lastToken, advance } = await setup();
    await service.request(player.email);
    const first = lastToken();
    await service.request(player.email);
    const second = lastToken();
    await expect(service.reset(first, NEW_PASSWORD)).rejects.toBeInstanceOf(InvalidPasswordResetTokenError);
    await expect(service.reset('A'.repeat(43), NEW_PASSWORD)).rejects.toBeInstanceOf(
      InvalidPasswordResetTokenError,
    );
    advance(PASSWORD_RESET_TTL_MS);
    await expect(service.reset(second, NEW_PASSWORD)).rejects.toBeInstanceOf(InvalidPasswordResetTokenError);
  });

  it('limite le nombre de liens envoyés à une même adresse par heure', async () => {
    const { service, player, sendResetLink, advance } = await setup();
    for (let i = 0; i < PASSWORD_RESET_MAX_PER_WINDOW + 2; i += 1) await service.request(player.email);
    expect(sendResetLink).toHaveBeenCalledTimes(PASSWORD_RESET_MAX_PER_WINDOW);
    advance(PASSWORD_RESET_WINDOW_MS + 1);
    await service.request(player.email);
    expect(sendResetLink).toHaveBeenCalledTimes(PASSWORD_RESET_MAX_PER_WINDOW + 1);
  });
});
