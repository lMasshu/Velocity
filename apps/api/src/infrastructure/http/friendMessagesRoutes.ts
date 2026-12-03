import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { toPublicPlayer } from '../../core/entities/player.js';
import { visibleProfileDetails } from '../../core/services/profileVisibility.js';
import type { IModerationRepository } from '../../core/ports/moderationRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type { IPrivateMessageRepository } from '../../core/ports/privateMessageRepository.js';
import type { ISocialRepository } from '../../core/ports/socialRepository.js';
import { readFeaturedAchievements } from '../../core/services/achievements.js';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';

const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const paramsSchema = z.object({ id: identifier });
const pageSchema = z.strictObject({
  before: identifier.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
const messageSchema = z.strictObject({
  clientMessageId: identifier,
  text: z.string().trim().min(1).max(2000).refine((text) => !text.includes('\0')),
});
const readSchema = z.strictObject({ through: identifier });

const forbidden = { error: 'Il faut vous suivre mutuellement pour discuter.' };
const PROFILE_ACTIVITY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export function registerFriendMessagesRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  players: IPlayerRepository,
  social: ISocialRepository,
  messages: IPrivateMessageRepository,
  moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
  achievements?: AchievementRepository,
): void {
  const profileUrl = '/api/friends/:id';
  const messagesUrl = '/api/friends/:id/messages';

  app.get('/api/messages/inbox', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = pageSchema.safeParse(req.query);
    if (!query.success) {
      return reply.code(400).send({ error: 'Paramètres de boîte de réception invalides.' });
    }
    const { before, limit } = query.data;
    const rows = await messages.inbox(req.user.sub, before, limit + 1);
    const conversations = rows.slice(0, limit);
    return {
      conversations,
      nextCursor: rows.length > limit ? conversations[limit - 1].lastMessage.id : null,
    };
  });

  app.get('/api/messages/unread-count', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { unreadCount: await messages.countUnread(req.user.sub) };
  });

  app.get(profileUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = paramsSchema.safeParse(req.params);
    if (!params.success || params.data.id === req.user.sub) {
      return reply.code(400).send({ error: 'Identifiant du joueur invalide.' });
    }

    const peerId = params.data.id;
    const player = await players.findById(peerId);
    // Bloqué dans un sens ou l'autre : le profil est introuvable, comme un compte inexistant.
    const hidden = await moderation.hiddenPlayerIds(req.user.sub);
    if (!player || hidden.includes(peerId)) {
      return reply.code(404).send({ error: 'Joueur introuvable.' });
    }
    const to = new Date();
    const from = new Date(to.getTime() - PROFILE_ACTIVITY_WINDOW_MS);
    const details = await social.profileDetails(req.user.sub, peerId, from, to);
    // Compte privé : hors amis, seulement l'en-tête du profil.
    const visible = visibleProfileDetails(player, details);
    const profile = { player: toPublicPlayer(player), ...visible };
    if (visible.restricted || !achievements) return profile;
    return { ...profile, featuredAchievements: await readFeaturedAchievements(achievements, peerId) };
  });

  app.get(messagesUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = paramsSchema.safeParse(req.params);
    const query = pageSchema.safeParse(req.query);
    if (!params.success || !query.success) {
      return reply.code(400).send({ error: 'Paramètres de conversation invalides.' });
    }

    const { before, limit } = query.data;
    const rows = await messages.list(req.user.sub, params.data.id, before, limit + 1);
    if (rows === null) return reply.code(403).send(forbidden);

    const page = rows.slice(0, limit).reverse();
    return {
      messages: page,
      nextCursor: rows.length > limit ? page[0].id : null,
    };
  });

  app.put(`${messagesUrl}/read-state`, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = paramsSchema.safeParse(req.params);
    const body = readSchema.safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: 'Repère de lecture invalide.' });
    }
    const result = await messages.markRead(req.user.sub, params.data.id, body.data.through);
    if (result === 'forbidden') return reply.code(403).send(forbidden);
    if (result === 'not-found') return reply.code(404).send({ error: 'Message introuvable dans la conversation.' });
    return reply.code(204).send();
  });

  app.post(
    messagesUrl,
    {
      preHandler: authenticate,
      bodyLimit: 16 * 1024,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const params = paramsSchema.safeParse(req.params);
      const body = messageSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: 'Le message doit contenir entre 1 et 2 000 caractères.' });
      }

      const message = await messages.send({
        senderId: req.user.sub,
        recipientId: params.data.id,
        ...body.data,
      });
      if (message === 'forbidden') return reply.code(403).send(forbidden);
      if (message === 'conflict') {
        return reply.code(409).send({ error: 'Cet envoi est déjà associé à un autre message.' });
      }
      return reply.code(201).send({ message });
    },
  );
}
