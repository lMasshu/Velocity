import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { generateKeyPair, SignJWT } from 'jose';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { AuthChallenges } from '../../../core/services/authChallenges.js';
import { PgAuthChallengeRepository } from './pgAuthChallengeRepo.js';
import { PgPasskeyRepository } from './pgPasskeyRepo.js';
import { buildTestApp, registerPlayer } from '../../../test/testApp.js';
import { Auth0IdentityVerifier } from '../../auth/auth0IdentityVerifier.js';
import { InMemoryAuthChallengeRepository } from '../inMemory/inMemoryAuthChallengeRepo.js';

const database = process.env.TEST_DATABASE_URL;

describe.skipIf(!database)('Clés d’accès PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: database });
  const challenges = new AuthChallenges(new PgAuthChallengeRepository(pool));
  const keys = new PgPasskeyRepository(pool);
  afterAll(() => pool.end());

  it('lie le défi au titulaire, le consomme une seule fois et révoque la clé', async () => {
    const playerId = randomUUID();
    const otherId = randomUUID();
    const credential = { id: randomUUID(), publicKey: new Uint8Array([1, 2, 3]), counter: 0 };
    try {
      for (const id of [playerId, otherId]) {
        await pool.query("INSERT INTO players (id, username, email, password_hash) VALUES ($1, $2, $3, 'test')", [
          id, id, `${id}@example.com`,
        ]);
      }

      const registration = await challenges.issue('passkey-registration', playerId);
      expect(await keys.register(registration.id, otherId, credential, new Date())).toBe(false);
      const outcomes = await Promise.all([
        keys.register(registration.id, playerId, credential, new Date()),
        keys.register(registration.id, playerId, credential, new Date()),
      ]);
      expect(outcomes.sort()).toEqual([false, true]);
      expect(await keys.find(credential.id)).toMatchObject({ playerId, credential });

      const attempt = await challenges.issue('passkey-login', null);
      expect(await keys.accept(attempt.id, playerId, credential, 1, new Date())).toBe(true);
      expect(await keys.accept(attempt.id, playerId, { ...credential, counter: 1 }, 2, new Date())).toBe(false);
      expect(await keys.remove(otherId, credential.id)).toBe('missing');
      expect(await keys.remove(playerId, credential.id)).toBe('removed');
      expect(await keys.find(credential.id)).toBeNull();
    } finally {
      await pool.query('DELETE FROM players WHERE id = ANY($1::uuid[])', [[playerId, otherId]]);
    }
  });

  it('conserve la dernière clé quand Google n’est pas disponible', async () => {
    const playerId = randomUUID();
    const credential = { id: randomUUID(), publicKey: new Uint8Array([1, 2, 3]), counter: 0 };
    await pool.query(
      'INSERT INTO players (id, username, email, auth0_sub) VALUES ($1, $2, $3, $4)',
      [playerId, playerId, `${playerId}@example.com`, `google-oauth2|${playerId}`],
    );
    try {
      const attempt = await challenges.issue('passkey-registration', playerId);
      expect(await keys.register(attempt.id, playerId, credential, new Date())).toBe(true);
      expect(await keys.remove(playerId, credential.id)).toBe('last');
      expect(await keys.find(credential.id)).not.toBeNull();
      expect(await keys.remove(playerId, credential.id, true)).toBe('removed');
    } finally {
      await pool.query('DELETE FROM players WHERE id = $1', [playerId]);
    }
  });

  it('accepte une session Auth0 ordinaire sans preuve récente, mais pas la gestion des clés', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const domain = 'tenant.example';
    const clientId = 'recette';
    const app = await buildTestApp({
      googleVerifier: new Auth0IdentityVerifier({ domain, clientId }, async () => publicKey),
      authChallengeRepo: new InMemoryAuthChallengeRepository(),
      passkeys: { repository: keys, rpID: 'recette.example', origins: [] },
    });
    try {
      const now = Math.floor(Date.now() / 1000);
      const options = async (authTime?: number) => {
        const idToken = await new SignJWT({
          email: 'google-test@example.com',
          email_verified: true,
          ...(authTime === undefined ? {} : { auth_time: authTime }),
        })
          .setProtectedHeader({ alg: 'RS256' })
          .setIssuer(`https://${domain}/`).setAudience(clientId)
          .setSubject('google-oauth2|42').setIssuedAt(now)
          .setExpirationTime(now + 600).sign(privateKey);
        const login = await app.inject({
          method: 'POST', url: '/api/auth/google', payload: { idToken },
        });
        expect(login.statusCode).toBe(200);
        return app.inject({
          method: 'POST', url: '/api/players/me/passkeys/options',
          headers: { authorization: `Bearer ${login.json().token}` },
        });
      };
      expect((await options(now - 600)).json().code).toBe('RECENT_SIGN_IN_REQUIRED');
      expect((await options()).statusCode).toBe(403);
      expect((await options(now)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('vérifie une clé et sa signature avant d’ouvrir une session, puis refuse le rejeu', async () => {
    const rpID = 'recette.example';
    const origin = `android:apk-key-hash:${randomBytes(32).toString('base64url')}`;
    const app = await buildTestApp({
      authChallengeRepo: new PgAuthChallengeRepository(pool),
      passkeys: { repository: keys, rpID, origins: [origin] },
    });
    const owner = await registerPlayer(app);
    try {
      await pool.query("INSERT INTO players (id, username, email, password_hash) VALUES ($1, $2, $3, 'test')", [
        owner.playerId, owner.playerId, `${owner.playerId}@example.com`,
      ]);
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const jwk = publicKey.export({ format: 'jwk' });
      const cose = isoCBOR.encode(new Map<number, number | Buffer>([
        [1, 2], [3, -7], [-1, 1],
        [-2, Buffer.from(jwk.x!, 'base64url')], [-3, Buffer.from(jwk.y!, 'base64url')],
      ]));
      const idBytes = randomBytes(32);
      const id = idBytes.toString('base64url');
      const identity = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
      const hash = (data: string | Buffer) => createHash('sha256').update(data).digest();
      const clientData = (type: string, challenge: string, credentialOrigin = origin) =>
        Buffer.from(JSON.stringify({ type, challenge, origin: credentialOrigin }));
      const authData = (flags: number, counter: number) => {
        const suffix = Buffer.alloc(5);
        suffix[0] = flags;
        suffix.writeUInt32BE(counter, 1);
        return Buffer.concat([hash(rpID), suffix]);
      };

      const options = await app.inject({
        method: 'POST', url: '/api/players/me/passkeys/options', headers: owner.headers,
      });
      expect(options.statusCode).toBe(200);
      const enrollment = options.json();
      const attestation = isoCBOR.encode(new Map<string, string | Map<string, never> | Buffer>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, never>()],
        ['authData', Buffer.concat([authData(0x45, 0), Buffer.alloc(16), Buffer.from([0, 32]), idBytes, cose])],
      ]));
      const registered = await app.inject({
        method: 'POST', url: '/api/players/me/passkeys/verify', headers: owner.headers,
        payload: {
          attemptId: enrollment.attemptId,
          credential: {
            ...identity,
            response: {
              clientDataJSON: clientData('webauthn.create', enrollment.publicKey.challenge).toString('base64url'),
              attestationObject: Buffer.from(attestation).toString('base64url'),
            },
          },
        },
      });
      expect(registered.statusCode, registered.body).toBe(204);

      const login = async (attempt: { attemptId: string; publicKey: { challenge: string } }, credentialOrigin: string) => {
        const data = clientData('webauthn.get', attempt.publicKey.challenge, credentialOrigin);
        const authenticatorData = authData(0x05, 1);
        return app.inject({
          method: 'POST', url: '/api/auth/passkeys/login/verify',
          payload: {
            attemptId: attempt.attemptId,
            credential: {
              ...identity,
              response: {
                clientDataJSON: data.toString('base64url'),
                authenticatorData: authenticatorData.toString('base64url'),
                signature: sign('sha256', Buffer.concat([authenticatorData, hash(data)]), privateKey).toString('base64url'),
                userHandle: enrollment.publicKey.user.id,
              },
            },
          },
        });
      };
      const loginOptions = async () => (await app.inject({
        method: 'POST', url: '/api/auth/passkeys/login/options',
      })).json();
      const attempt = await loginOptions();
      expect((await login(attempt, 'https://other.example')).statusCode).toBe(401);
      const session = await login(attempt, origin);
      expect(session.statusCode, session.body).toBe(200);
      expect(session.json().player.id).toBe(owner.playerId);
      expect((await login(attempt, origin)).statusCode).toBe(401);
      expect((await app.inject({
        method: 'DELETE', url: `/api/players/me/passkeys/${id}`, headers: owner.headers,
      })).statusCode).toBe(204);
      expect((await login(await loginOptions(), origin)).statusCode).toBe(401);
    } finally {
      await app.close();
      await pool.query('DELETE FROM players WHERE id = $1', [owner.playerId]);
    }
  });
});
