import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { z } from 'zod';
import { activeAccountRestriction, type Player } from '../../core/entities/player.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type { AuthChallenges } from '../../core/services/authChallenges.js';
import type { PgPasskeyRepository } from '../repositories/postgres/pgPasskeyRepo.js';

const encoded = z.string().regex(/^[A-Za-z0-9_-]+$/).max(64 * 1024);
const credential = z.object({
  id: encoded,
  rawId: encoded,
  type: z.literal('public-key'),
  clientExtensionResults: z.object({}).default({}),
});
const registration = z.object({
  attemptId: z.uuid(),
  credential: credential.extend({
    response: z.object({ clientDataJSON: encoded, attestationObject: encoded }),
  }),
});
const authentication = z.object({
  attemptId: z.uuid(),
  credential: credential.extend({
    response: z.object({
      clientDataJSON: encoded,
      authenticatorData: encoded,
      signature: encoded,
      userHandle: encoded.nullish().transform((value) => value ?? undefined),
    }),
  }),
});

const userHandle = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex');

export function registerPasskeyRoutes(app: FastifyInstance, deps: {
  rpID: string;
  origins: string[];
  challenges: AuthChallenges;
  passkeys: PgPasskeyRepository;
  players: IPlayerRepository;
  authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  sessionFor: (player: Player) => unknown;
  googleLoginAvailable: boolean;
  rateLimit: number;
}) {
  const { rpID, origins, challenges, passkeys, players, authenticate, sessionFor } = deps;
  const limits = { config: { rateLimit: { max: deps.rateLimit, timeWindow: '1 minute' } } };
  const recent = async (request: FastifyRequest, reply: FastifyReply) => {
    await authenticate(request, reply);
    if (reply.sent) return;
    const age = Math.floor(Date.now() / 1000) - (request.user.authenticatedAt ?? 0);
    if (age < 0 || age > 5 * 60) {
      return reply.status(403).send({
        code: 'RECENT_SIGN_IN_REQUIRED',
        error: 'Reconnectez-vous pour modifier vos clés d’accès.',
      });
    }
  };
  const management = { ...limits, preHandler: recent };
  const invalid = (reply: FastifyReply) =>
    reply.status(401).send({ error: 'Preuve de clé d’accès invalide ou expirée.' });

  app.post('/api/auth/passkeys/login/options', limits, async (_req, reply) => {
    const attempt = await challenges.issue('passkey-login', null);
    const publicKey = await generateAuthenticationOptions({
      rpID, challenge: Buffer.from(attempt.nonce, 'base64url'), userVerification: 'required',
    });
    return reply.header('Cache-Control', 'no-store').send({ attemptId: attempt.id, publicKey });
  });

  app.post('/api/auth/passkeys/login/verify', limits, async (req, reply) => {
    const parsed = authentication.safeParse(req.body);
    if (!parsed.success) return invalid(reply);
    const { attemptId, credential: response } = parsed.data;
    const attempt = await challenges.read(attemptId, 'passkey-login', null);
    if (!attempt) return invalid(reply);
    const stored = await passkeys.find(response.id);
    if (!stored || response.response.userHandle !== userHandle(stored.playerId).toString('base64url')) {
      return invalid(reply);
    }
    let result;
    try {
      result = await verifyAuthenticationResponse({
        response, credential: stored.credential, expectedChallenge: attempt.nonce,
        expectedRPID: rpID, expectedOrigin: origins, requireUserVerification: true,
      });
    } catch {
      return invalid(reply);
    }
    if (!result.verified || !(await passkeys.accept(
      attemptId, stored.playerId, stored.credential, result.authenticationInfo.newCounter, new Date(),
    ))) return invalid(reply);

    const player = await players.findById(stored.playerId);
    if (!player) return invalid(reply);
    const restriction = activeAccountRestriction(player);
    return restriction ? reply.status(403).send(restriction) : sessionFor(player);
  });

  app.get('/api/players/me/passkeys', { ...limits, preHandler: authenticate }, async (req, reply) =>
    reply.header('Cache-Control', 'no-store').send(await passkeys.list(req.user.sub)),
  );

  app.post('/api/players/me/passkeys/options', management, async (req, reply) => {
    const player = await players.findById(req.user.sub);
    if (!player) return reply.status(401).send({ error: 'Authentification requise.' });
    const attempt = await challenges.issue('passkey-registration', player.id);
    const existing = await passkeys.list(player.id);
    const publicKey = await generateRegistrationOptions({
      rpID, rpName: 'Stride Quest', userID: userHandle(player.id), userName: player.email,
      challenge: Buffer.from(attempt.nonce, 'base64url'), attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map(({ id }) => ({ id })),
    });
    return reply.header('Cache-Control', 'no-store').send({ attemptId: attempt.id, publicKey });
  });

  app.post('/api/players/me/passkeys/verify', management, async (req, reply) => {
    const invalidRegistration = () => reply.status(400).send({
      error: 'La demande de création de clé d’accès a expiré ou est invalide.',
    });
    const parsed = registration.safeParse(req.body);
    if (!parsed.success) return invalidRegistration();
    const { attemptId, credential: response } = parsed.data;
    const attempt = await challenges.read(attemptId, 'passkey-registration', req.user.sub);
    if (!attempt) return invalidRegistration();
    let result;
    try {
      result = await verifyRegistrationResponse({
        response, expectedChallenge: attempt.nonce, expectedRPID: rpID,
        expectedOrigin: origins, requireUserVerification: true,
      });
    } catch {
      return invalidRegistration();
    }
    const player = await players.findById(req.user.sub);
    if (!player) return reply.status(401).send({ error: 'Authentification requise.' });
    const restriction = activeAccountRestriction(player);
    if (restriction) return reply.status(403).send(restriction);
    if (!result.verified || !(await passkeys.register(
      attemptId, req.user.sub, result.registrationInfo.credential, new Date(),
    ))) return invalidRegistration();
    return reply.status(204).send();
  });

  app.delete('/api/players/me/passkeys/:id', management, async (req, reply) => {
    const parsed = z.object({ id: encoded }).safeParse(req.params);
    const result = parsed.success
      ? await passkeys.remove(req.user.sub, parsed.data.id, deps.googleLoginAvailable)
      : 'missing';
    if (result === 'removed') return reply.status(204).send();
    if (result === 'last') return reply.status(409).send({ error: 'Conservez au moins une méthode de connexion.' });
    return reply.status(404).send({ error: 'Clé d’accès introuvable.' });
  });
}
