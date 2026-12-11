import { createHash, randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { PrivacyRepository } from '../../core/ports/privacyRepository.js';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

it('ne traite une demande que pour le compte du jeton', async () => {
  const repository: PrivacyRepository = {
    listMine: vi.fn().mockResolvedValue([]),
    submit: vi.fn().mockResolvedValue('created'),
    confirm: vi.fn().mockResolvedValue(true),
    addSupplement: vi.fn().mockResolvedValue(false),
    readExport: vi.fn().mockResolvedValue(null),
    listForOfficer: vi.fn().mockResolvedValue(null),
    respond: vi.fn().mockResolvedValue('forbidden'),
  };
  const app = await buildTestApp({
    privacy: {
      repository,
      contact: 'privacy@example.com',
      sendConfirmation: vi.fn(),
    },
  });
  try {
    const player = await registerPlayer(app);
    const url = '/api/privacy/requests';
    const payload = { kind: 'access', detail: 'Je souhaite accéder à mes données.' };
    expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(401);
    expect((await app.inject({
      method: 'POST', url, headers: player.headers,
      payload: { ...payload, playerId: randomUUID() },
    })).statusCode).toBe(400);
    expect((await app.inject({
      method: 'POST', url, headers: player.headers, payload,
    })).statusCode).toBe(201);
    expect(repository.submit).toHaveBeenCalledExactlyOnceWith(
      player.playerId, payload.kind, payload.detail, null,
    );
    expect((await app.inject({
      method: 'GET', url: '/api/admin/privacy/requests', headers: player.headers,
    })).statusCode).toBe(403);
  } finally {
    await app.close();
  }
});

it('n’envoie la confirmation qu’à l’adresse du compte et ne garde que son empreinte', async () => {
  const submit = vi.fn<PrivacyRepository['submit']>().mockResolvedValue('confirmation_pending');
  const mail = vi.fn<(email: string, token: string) => Promise<void>>().mockResolvedValue(undefined);
  const repository: PrivacyRepository = {
    submit,
    listMine: vi.fn(),
    confirm: vi.fn(),
    addSupplement: vi.fn(),
    readExport: vi.fn(),
    listForOfficer: vi.fn(),
    respond: vi.fn(),
  };
  const app = await buildTestApp({
    privacy: { repository, contact: 'privacy@example.com', sendConfirmation: mail },
  });
  try {
    const email = `privacy-${randomUUID()}@example.test`;
    const player = await registerPlayer(app, { email });
    const res = await app.inject({
      method: 'POST', url: '/api/privacy/requests', headers: player.headers,
      payload: { kind: 'erasure' },
    });
    expect(res.statusCode).toBe(201);
    const [, token] = mail.mock.calls[0];
    expect(mail).toHaveBeenCalledExactlyOnceWith(email, expect.stringMatching(/^[A-Za-z0-9_-]{43}$/));
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      player.playerId, 'erasure', '', createHash('sha256').update(token).digest('hex'),
    );
    expect(res.body).not.toContain(token);
  } finally {
    await app.close();
  }
});
