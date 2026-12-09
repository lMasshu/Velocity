import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  PRIVACY_DECISIONS, PRIVACY_KINDS, type PrivacyRepository,
} from '../../core/ports/privacyRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';

export interface PrivacyOptions {
  repository: PrivacyRepository;
  contact: string;
  webOrigin?: string;
  sendConfirmation(email: string, token: string): Promise<void>;
  canSubmit?(email: string): boolean;
}

const submission = z.strictObject({
  kind: z.enum(PRIVACY_KINDS),
  detail: z.string().trim().max(2000).default(''),
});
const confirmation = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const response = z.strictObject({
  decision: z.enum(PRIVACY_DECISIONS),
  message: z.string().trim().min(1).max(4000),
  exportedJson: z.string().max(250_000).optional(),
});
const supplement = z.strictObject({ message: z.string().trim().min(1).max(2000) });
const params = z.object({ id: z.string().uuid() });
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function registerPrivacyRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  players: IPlayerRepository,
  options?: PrivacyOptions,
) {
  app.get('/api/privacy/configuration', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return {
      enabled: !!options, contact: options?.contact ?? null, pilot: !!options?.canSubmit,
      webOrigin: options?.webOrigin ?? null,
    };
  });
  if (!options) return;

  app.register(async (scope) => {
    scope.addHook('onRequest', async (_req, reply) => {
      reply.header('Cache-Control', 'no-store');
    });
    const { repository } = options;
    scope.get('/api/privacy/requests', { preHandler: authenticate }, async (req) => (
      repository.listMine(req.user.sub)
    ));

    scope.post('/api/privacy/requests', {
      preHandler: authenticate,
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
    }, async (req, reply) => {
      const parsed = submission.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Demande invalide.' });
      const { kind, detail } = parsed.data;
      const player = await players.findById(req.user.sub);
      if (!player) return reply.code(401).send({ error: 'Authentification requise.' });
      if (options.canSubmit && !options.canSubmit(player.email)) {
        return reply.code(403).send({ error: 'Ce parcours de recette est réservé aux comptes de test.' });
      }
      const token = kind === 'erasure' ? randomBytes(32).toString('base64url') : null;
      const result = await repository.submit(player.id, kind, detail, token ? hash(token) : null);
      if (result === 'already_open') {
        return reply.code(409).send({ error: 'Une demande de ce type est déjà ouverte.' });
      }
      if (token) {
        try {
          await options.sendConfirmation(player.email, token);
        } catch {
          return reply.code(503).send({
            error: 'Confirmation non envoyée. Vous pouvez réessayer après 30 minutes ou écrire au contact indiqué.',
          });
        }
      }
      return reply.code(201).send({ status: result });
    });

    scope.post('/api/privacy/requests/confirmation', {
      preHandler: authenticate,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    }, async (req, reply) => {
      const parsed = confirmation.safeParse(req.body);
      if (!parsed.success || !await repository.confirm(req.user.sub, hash(parsed.data.token))) {
        return reply.code(400).send({ error: 'Lien de confirmation invalide ou expiré.' });
      }
      return reply.code(204).send();
    });

    scope.post('/api/privacy/requests/:id/supplement', { preHandler: authenticate }, async (req, reply) => {
      const id = params.safeParse(req.params);
      const input = supplement.safeParse(req.body);
      if (!id.success || !input.success) return reply.code(400).send({ error: 'Complément invalide.' });
      if (!await repository.addSupplement(req.user.sub, id.data.id, input.data.message)) {
        return reply.code(404).send({ error: 'Demande de complément introuvable.' });
      }
      return reply.code(204).send();
    });

    scope.get('/api/privacy/requests/:id/export', { preHandler: authenticate }, async (req, reply) => {
      const input = params.safeParse(req.params);
      const data = input.success ? await repository.readExport(req.user.sub, input.data.id) : null;
      if (data === null) return reply.code(404).send({ error: 'Export introuvable ou expiré.' });
      return reply.type('application/json; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="velocity-donnees.json"')
        .send(data);
    });

    scope.get('/api/admin/privacy/requests', { preHandler: authenticate }, async (req, reply) => {
      const requests = await repository.listForOfficer(req.user.sub);
      if (!requests) return reply.code(403).send({ error: 'Accès réservé à l’équipe RGPD.' });
      return requests;
    });

    scope.post('/api/admin/privacy/requests/:id', { preHandler: authenticate }, async (req, reply) => {
      const id = params.safeParse(req.params);
      const input = response.safeParse(req.body);
      if (!id.success || !input.success) return reply.code(400).send({ error: 'Décision invalide.' });
      const exported = input.data.exportedJson?.trim() || null;
      if (exported) {
        try {
          const value: unknown = JSON.parse(exported);
          if (typeof value !== 'object' || value === null) throw new Error();
        } catch {
          return reply.code(400).send({ error: 'L’export doit être un document JSON valide.' });
        }
      }
      const result = await repository.respond(
        req.user.sub, id.data.id, input.data.decision, input.data.message, exported,
      );
      if (result === 'forbidden') return reply.code(403).send({ error: 'Accès réservé à l’équipe RGPD.' });
      if (result !== 'saved') return reply.code(409).send({ error: 'Cette décision ne peut pas être enregistrée.' });
      return reply.code(204).send();
    });
  });
}
