import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { Activity } from '../../core/entities/activity.js';
import { activeAccountRestriction, toPublicPlayer, type Player } from '../../core/entities/player.js';
import { achievementShowcase } from '../../core/services/achievementShowcase.js';
import { readFeaturedAchievements } from '../../core/services/achievements.js';
import { friendActivityView } from '../../core/services/friendActivityView.js';
import {
  canSeeAchievements,
  canSeeActivities,
  visibleProfileDetails,
} from '../../core/services/profileVisibility.js';
import type { GroupChatService } from '../../core/services/groupChatService.js';
import type { MessageSignals } from '../../core/services/messageSignals.js';
import type { AchievementRepository } from '../../core/ports/achievementRepository.js';
import type { RewardRepository } from '../../core/ports/rewardRepository.js';
import { equippedBannerView } from '../../core/services/rewards.js';
import type { IActivityRepository } from '../../core/ports/activityRepository.js';
import type { IModerationRepository } from '../../core/ports/moderationRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import type { IPrivateMessageRepository } from '../../core/ports/privateMessageRepository.js';
import type { ISocialRepository } from '../../core/ports/socialRepository.js';
import type { TeamService } from '../../core/services/teamService.js';
import type { createInboxCursor } from './inboxCursor.js';
import { TYPING_RATE_LIMIT } from './messageEventsRoutes.js';
import { perPlayerLimit } from './teamRoutes.js';
import {
  EDIT_WINDOW_CLOSED_REPLY,
  MESSAGE_DELETED_REPLY,
  MESSAGE_NOT_FOUND_REPLY,
  REPLY_UNAVAILABLE_REPLY,
  type MessageRefusalReply,
} from './messageRefusals.js';

const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const paramsSchema = z.object({ id: identifier });
const friendActivityParamsSchema = z.object({ id: identifier, activityId: identifier });
const pageSchema = z.strictObject({
  before: identifier.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
const inboxPageSchema = pageSchema.extend({ before: z.string().max(80).optional() });
const messageText = z.string().trim().min(1).max(2000).refine((text) => !text.includes('\0'));
const messageSchema = z.strictObject({
  clientMessageId: identifier,
  text: messageText,
  // Facultatif : absent ou `null` pour un message qui ne répond à rien.
  replyToId: identifier.nullish().transform((value) => value ?? undefined),
});
const editSchema = z.strictObject({ text: messageText });
const messageParamsSchema = z.object({ id: identifier, messageId: identifier });
const readSchema = z.strictObject({ through: identifier });

const forbidden = { error: 'Il faut vous suivre mutuellement pour discuter.' };
const notFound = { error: 'Joueur introuvable.' };
const invalidText = { error: 'Le message doit contenir entre 1 et 2 000 caractères.' };
const invalidConversation = { error: 'Paramètres de conversation invalides.' };
/** Envoi, modification et suppression d'un message : 60 par minute, comme l'envoi. */
const messageWriteLimit = { rateLimit: { max: 60, timeWindow: '1 minute' } };

/** Corps d'un refus propre à un message (`messageRefusals.ts`). */
const refusalBody = ({ error, code }: MessageRefusalReply) => ({ error, code });
/** Même réponse pour tous les refus : elle ne dit pas si le joueur ou la sortie existe. */
const activityNotFound = { error: 'Sortie introuvable.' };
const PROFILE_ACTIVITY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Joueur consulté, ou la réponse d'erreur à renvoyer. */
type PeerLookup = { player: Player } | { status: 400 | 404; error: string };

/** Sortie d'un ami que le lecteur a le droit de voir, avec son propriétaire. */
interface VisibleFriendActivity {
  player: Player;
  activity: Activity;
}

/** Période du bilan d'activité affiché sur un profil : les 30 derniers jours. */
function recentActivityWindow(): [from: Date, to: Date] {
  const to = new Date();
  return [new Date(to.getTime() - PROFILE_ACTIVITY_WINDOW_MS), to];
}

export function registerFriendMessagesRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  players: IPlayerRepository,
  social: ISocialRepository,
  messages: IPrivateMessageRepository,
  groupChats: Pick<GroupChatService, 'unreadCount'>,
  moderation: Pick<IModerationRepository, 'hiddenPlayerIds'>,
  activities: Pick<IActivityRepository, 'findById'>,
  inboxCursor: ReturnType<typeof createInboxCursor>,
  teams: Pick<TeamService, 'visibleTeamName'>,
  /** Signaux en temps réel, publiés après chaque écriture réussie, sans l'attendre. */
  signals: MessageSignals,
  achievementRepo?: AchievementRepository,
  rewardRepo?: RewardRepository,
  /** Heure des modifications et suppressions de messages ; `new Date()` par défaut. */
  now: () => Date = () => new Date(),
): void {
  const profileUrl = '/api/friends/:id';
  const messagesUrl = '/api/friends/:id/messages';
  const achievementsUrl = '/api/friends/:id/achievements';
  const activityUrl = '/api/friends/:id/activities/:activityId';

  /**
   * Joueur que `viewerId` peut voir, ou `null` s'il lui est introuvable : compte inexistant,
   * blocage dans un sens ou l'autre, ou compte restreint par la modération (banni, ou suspendu
   * sans fin ou jusqu'à une date future). Les trois cas reçoivent la même réponse.
   */
  async function findVisiblePeer(viewerId: string, peerId: string): Promise<Player | null> {
    const [player, hidden] = await Promise.all([
      players.findById(peerId),
      moderation.hiddenPlayerIds(viewerId),
    ]);
    if (!player || hidden.includes(peerId) || activeAccountRestriction(player)) return null;
    return player;
  }

  /** Profil consultable : identifiant valide, autre que soi, compte visible du lecteur. */
  async function lookUpPeer(viewerId: string, rawParams: unknown): Promise<PeerLookup> {
    const params = paramsSchema.safeParse(rawParams);
    if (!params.success || params.data.id === viewerId) {
      return { status: 400, error: 'Identifiant du joueur invalide.' };
    }
    const player = await findVisiblePeer(viewerId, params.data.id);
    return player ? { player } : { status: 404, ...notFound };
  }

  /**
   * Sortie `activityId` du joueur `peerId` si le lecteur peut la voir, sinon null : sa propre
   * sortie (lue par /api/activities/:id), joueur introuvable pour lui (inconnu, bloqué dans un
   * sens ou l'autre, ou compte restreint par la modération), sorties réservées
   * (canSeeActivities), sortie inconnue ou d'un autre joueur.
   */
  async function findVisibleFriendActivity(
    viewerId: string,
    peerId: string,
    activityId: string,
  ): Promise<VisibleFriendActivity | null> {
    if (peerId === viewerId) return null;
    const player = await findVisiblePeer(viewerId, peerId);
    if (!player) return null;

    if (!canSeeActivities(player, await social.followRelationship(viewerId, peerId))) return null;

    // La sortie doit appartenir au joueur demandé : l'identifiant d'un autre ne passe pas.
    const activity = await activities.findById(activityId);
    if (!activity || activity.playerId !== peerId) return null;
    return { player, activity };
  }

  app.get('/api/messages/inbox', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const invalid = { error: 'Paramètres de boîte de réception invalides.' };
    const query = inboxPageSchema.safeParse(req.query);
    if (!query.success) {
      return reply.code(400).send(invalid);
    }
    const { before, limit } = query.data;
    const playerId = req.user.sub;
    const position = before === undefined ? undefined : inboxCursor.decode(playerId, before);
    if (position === null) return reply.code(400).send(invalid);

    const rows = await messages.inbox(playerId, position, limit + 1);
    return {
      conversations: rows.slice(0, limit).map(({ conversation }) => conversation),
      nextCursor: rows.length > limit ? inboxCursor.encode(playerId, rows[limit - 1].position) : null,
    };
  });

  app.get('/api/messages/unread-count', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    // `unreadCount` reste le 1 à 1 seul : c'est le seul nombre que lisent les APK installées.
    const [unreadCount, groupUnreadCount] = await Promise.all([
      messages.countUnread(req.user.sub),
      groupChats.unreadCount(req.user.sub),
    ]);
    return { unreadCount, groupUnreadCount };
  });

  app.get(profileUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const peer = await lookUpPeer(req.user.sub, req.params);
    if ('error' in peer) return reply.code(peer.status).send({ error: peer.error });

    const { player } = peer;
    const details = await social.profileDetails(req.user.sub, player.id, ...recentActivityWindow());
    // Compte privé : hors amis, seulement l'en-tête du profil.
    const visible = visibleProfileDetails(player, details);
    const profile = { player: toPublicPlayer(player), ...visible };
    if (visible.restricted) return profile;
    // La bannière suit le reste du profil : un événement localisé pourrait révéler une région.
    const [teamName, featuredAchievements, rewards] = await Promise.all([
      teams.visibleTeamName(req.user.sub, player.id),
      achievementRepo ? readFeaturedAchievements(achievementRepo, player.id) : undefined,
      rewardRepo?.readState(player.id),
    ]);
    const banner = rewards ? equippedBannerView(rewards.facts, rewards.equipped) : null;
    return {
      ...profile,
      ...(teamName ? { teamName } : {}),
      ...(featuredAchievements ? { featuredAchievements } : {}),
      ...(banner ? { banner } : {}),
    };
  });

  // Trophées et exploits : mêmes contrôles que le profil, réservés aux abonnés (aux amis
  // pour un compte privé). Seuls les acquis et les records sortent, jamais la progression.
  app.get(achievementsUrl, {
    preHandler: authenticate,
    config: {
      rateLimit: {
        hook: 'preHandler',
        keyGenerator: (req) => req.user.sub,
        max: 30,
        timeWindow: '1 minute',
      },
    },
  }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const peer = await lookUpPeer(req.user.sub, req.params);
    if ('error' in peer) return reply.code(peer.status).send({ error: peer.error });
    if (!achievementRepo) return reply.code(503).send({ error: 'Accomplissements indisponibles.' });

    const { player } = peer;
    const relation = await social.followRelationship(req.user.sub, player.id);
    if (!canSeeAchievements(player, relation)) {
      return reply.code(403).send({ error: 'Trophées réservés aux abonnés de ce joueur.' });
    }
    const [claims, facts] = await Promise.all([
      achievementRepo.listClaims(player.id),
      achievementRepo.readFacts(player.id),
    ]);
    return achievementShowcase(facts, claims);
  });

  // Détail d'une sortie d'un ami : mêmes droits que le fil (canSeeActivities). Les positions
  // n'y figurent que si le joueur montre sa carte, hors des disques masqués (#120).
  app.get(activityUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = friendActivityParamsSchema.safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: 'Identifiant du joueur ou de la sortie invalide.' });
    }

    const { id: peerId, activityId } = params.data;
    const visible = await findVisibleFriendActivity(req.user.sub, peerId, activityId);
    if (!visible) return reply.code(404).send(activityNotFound);

    return {
      player: toPublicPlayer(visible.player),
      activity: friendActivityView(visible.activity, visible.player.trackPrivacy),
    };
  });

  app.get(messagesUrl, { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = paramsSchema.safeParse(req.params);
    const query = pageSchema.safeParse(req.query);
    if (!params.success || !query.success) {
      return reply.code(400).send({ error: 'Paramètres de conversation invalides.' });
    }

    // Compte inconnu, bloqué ou sanctionné : conversation introuvable, comme le profil.
    if (!(await findVisiblePeer(req.user.sub, params.data.id))) return reply.code(404).send(notFound);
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
    if (!(await findVisiblePeer(req.user.sub, params.data.id))) return reply.code(404).send(notFound);
    const result = await messages.markRead(req.user.sub, params.data.id, body.data.through);
    if (result === 'forbidden') return reply.code(403).send(forbidden);
    if (result === 'not-found') return reply.code(404).send({ error: 'Message introuvable dans la conversation.' });
    // Rien de marqué (conversation déjà lue, repère sur son propre message) : aucun signal,
    // qui dirait seulement au pair que le lecteur vient d'ouvrir la conversation.
    if (result === 'marked') void signals.conversationRead(req.user.sub, params.data.id);
    return reply.code(204).send();
  });

  // « En train d'écrire » : mêmes contrôles qu'un envoi, rien n'est stocké. Débit par joueur.
  app.post(
    '/api/friends/:id/typing',
    { preHandler: authenticate, bodyLimit: 1024, config: perPlayerLimit(TYPING_RATE_LIMIT, '1 minute') },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const peer = await lookUpPeer(req.user.sub, req.params);
      if ('error' in peer) return reply.code(peer.status).send({ error: peer.error });

      const { following, followsMe } = await social.followRelationship(req.user.sub, peer.player.id);
      if (!following || !followsMe) return reply.code(403).send(forbidden);

      // 204 que le signal parte ou non : la réponse ne dit rien du « Vu » de l'autre.
      void signals.conversationTyping(req.user.sub, peer.player.id);
      return reply.code(204).send();
    },
  );

  app.post(
    messagesUrl,
    {
      preHandler: authenticate,
      bodyLimit: 16 * 1024,
      config: messageWriteLimit,
    },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const params = paramsSchema.safeParse(req.params);
      const body = messageSchema.safeParse(req.body);
      if (!params.success || !body.success) {
        return reply.code(400).send(invalidText);
      }
      // Rien n'est stocké pour un compte sanctionné : il ne recevrait le message qu'à sa réactivation.
      if (!(await findVisiblePeer(req.user.sub, params.data.id))) return reply.code(404).send(notFound);

      const { clientMessageId, text, replyToId } = body.data;
      const message = await messages.send({
        senderId: req.user.sub,
        recipientId: params.data.id,
        clientMessageId,
        text,
        ...(replyToId === undefined ? {} : { replyToId }),
      });
      if (message === 'forbidden') return reply.code(403).send(forbidden);
      if (message === 'conflict') {
        return reply.code(409).send({ error: 'Cet envoi est déjà associé à un autre message.' });
      }
      if (message === 'reply-unavailable') {
        return reply.code(REPLY_UNAVAILABLE_REPLY.status).send(refusalBody(REPLY_UNAVAILABLE_REPLY));
      }
      void signals.conversationChanged(req.user.sub, params.data.id);
      return reply.code(201).send({ message });
    },
  );

  // Modification d'un de ses messages, moins de 15 minutes après son envoi : mêmes contrôles
  // qu'un envoi (joueur visible, suivi réciproque), puis les refus propres au message.
  app.patch(
    `${messagesUrl}/:messageId`,
    { preHandler: authenticate, bodyLimit: 16 * 1024, config: messageWriteLimit },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const params = messageParamsSchema.safeParse(req.params);
      if (!params.success) return reply.code(400).send(invalidConversation);
      const body = editSchema.safeParse(req.body);
      if (!body.success) return reply.code(400).send(invalidText);
      if (!(await findVisiblePeer(req.user.sub, params.data.id))) return reply.code(404).send(notFound);

      const edited = await messages.edit({
        playerId: req.user.sub,
        peerId: params.data.id,
        messageId: params.data.messageId,
        text: body.data.text,
        now: now(),
      });
      if (edited === 'forbidden') return reply.code(403).send(forbidden);
      if (typeof edited === 'string') {
        const refusal = {
          'message-not-found': MESSAGE_NOT_FOUND_REPLY,
          'message-deleted': MESSAGE_DELETED_REPLY,
          'edit-window-closed': EDIT_WINDOW_CLOSED_REPLY,
        }[edited];
        return reply.code(refusal.status).send(refusalBody(refusal));
      }
      void signals.conversationChanged(req.user.sub, params.data.id);
      return { message: edited };
    },
  );

  // Suppression pour tout le monde d'un de ses messages, sans limite de temps ; idempotente.
  app.delete(
    `${messagesUrl}/:messageId`,
    { preHandler: authenticate, config: messageWriteLimit },
    async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const params = messageParamsSchema.safeParse(req.params);
      if (!params.success) return reply.code(400).send(invalidConversation);
      if (!(await findVisiblePeer(req.user.sub, params.data.id))) return reply.code(404).send(notFound);

      const removed = await messages.remove({
        playerId: req.user.sub,
        peerId: params.data.id,
        messageId: params.data.messageId,
        now: now(),
      });
      if (removed === 'forbidden') return reply.code(403).send(forbidden);
      if (removed === 'message-not-found') {
        return reply.code(MESSAGE_NOT_FOUND_REPLY.status).send(refusalBody(MESSAGE_NOT_FOUND_REPLY));
      }
      void signals.conversationChanged(req.user.sub, params.data.id);
      return reply.code(204).send();
    },
  );
}
