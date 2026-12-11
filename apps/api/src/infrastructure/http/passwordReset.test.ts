import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, registerPlayer } from '../../test/testApp.js';

const OLD_PASSWORD = 'Motdepasse-solide1!';
const NEW_PASSWORD = 'Nouveau-mot-2-passe!';

describe('Mot de passe oublié', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup() {
    const sendResetLink = vi.fn<(email: string, token: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    app = await buildTestApp({ passwordReset: { mailer: { sendResetLink } } });
    return { app, sendResetLink };
  }

  const forgot = (target: FastifyInstance, email: string) =>
    target.inject({ method: 'POST', url: '/api/auth/password/forgot', payload: { email } });
  const reset = (target: FastifyInstance, token: string, password = NEW_PASSWORD) =>
    target.inject({ method: 'POST', url: '/api/auth/password/reset', payload: { token, password } });
  const login = (target: FastifyInstance, email: string, password: string) =>
    target.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

  it('répond de la même façon pour une adresse connue ou inconnue', async () => {
    const { app, sendResetLink } = await setup();
    await registerPlayer(app, { email: 'connue@example.com' });

    const known = await forgot(app, 'connue@example.com');
    const unknown = await forgot(app, 'inconnue@example.com');
    expect(known.statusCode).toBe(202);
    expect(unknown.statusCode).toBe(202);
    expect(known.body).toBe(unknown.body);
    expect(known.json()).toEqual({
      message: 'Si un compte existe pour cette adresse, un e-mail vient d’être envoyé.',
    });
    await vi.waitFor(() => expect(sendResetLink).toHaveBeenCalledTimes(1));
    expect(sendResetLink).toHaveBeenCalledWith('connue@example.com', expect.any(String));
    // Le jeton ne part que par e-mail.
    expect(known.body).not.toContain(sendResetLink.mock.calls[0][1]);
  });

  it('change le mot de passe, ferme les sessions et refuse un lien déjà utilisé', async () => {
    const { app, sendResetLink } = await setup();
    const email = 'lea@example.com';
    const session = await registerPlayer(app, { email, password: OLD_PASSWORD });
    expect((await app.inject({ method: 'GET', url: '/api/players/me', headers: session.headers })).statusCode)
      .toBe(200);

    await forgot(app, email);
    await vi.waitFor(() => expect(sendResetLink).toHaveBeenCalledTimes(1));
    const token = sendResetLink.mock.calls[0][1];

    // Même politique qu'à l'inscription.
    const weak = await reset(app, token, 'trop-faible');
    expect(weak.statusCode).toBe(400);

    expect((await reset(app, token)).statusCode).toBe(204);
    const again = await reset(app, token);
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({ code: 'INVALID_RESET_TOKEN' });

    const closed = await app.inject({ method: 'GET', url: '/api/players/me', headers: session.headers });
    expect(closed.statusCode).toBe(401);
    expect((await login(app, email, OLD_PASSWORD)).statusCode).toBe(401);
    const fresh = await login(app, email, NEW_PASSWORD);
    expect(fresh.statusCode).toBe(200);
    const headers = { authorization: `Bearer ${fresh.json().token}` };
    expect((await app.inject({ method: 'GET', url: '/api/players/me', headers })).statusCode).toBe(200);
  });

  it('refuse un jeton mal formé ou inconnu sans rien révéler', async () => {
    const { app } = await setup();
    expect((await reset(app, 'court')).statusCode).toBe(400);
    const unknown = await reset(app, 'A'.repeat(43));
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ code: 'INVALID_RESET_TOKEN' });
  });

  it('répond 503 quand l’envoi de courriel n’est pas configuré', async () => {
    app = await buildTestApp();
    expect((await forgot(app, 'lea@example.com')).statusCode).toBe(503);
    expect((await reset(app, 'A'.repeat(43))).statusCode).toBe(503);
  });

  it('valide l’adresse saisie', async () => {
    const { app } = await setup();
    expect((await forgot(app, 'pas-une-adresse')).statusCode).toBe(400);
  });
});
