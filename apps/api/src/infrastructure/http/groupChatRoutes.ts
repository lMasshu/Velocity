import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type {
  GroupChatDetails,
  GroupChatMessage,
  GroupChatPlayer,
  GroupChatSummary,
} from '../../core/entities/groupChat.js';
import {
  GROUP_CHAT_MAX_ADDITIONS,
  GROUP_CHAT_MAX_GROUPS_PER_PLAYER,
  GROUP_CHAT_MAX_INITIAL_FRIENDS,
  GROUP_CHAT_MIN_ADDITIONS,
  GROUP_CHAT_MIN_INITIAL_FRIENDS,
  GROUP_CHAT_NAME_MAX_LENGTH,
  GROUP_CHAT_NAME_MIN_LENGTH,
  GROUP_CHAT_PAGE_DEFAULT_LIMIT,
  GROUP_CHAT_PAGE_MAX_LIMIT,
  GROUP_CHAT_PAGE_MIN_LIMIT,
  hasDistinctPlayerIds,
  isValidGroupChatMessageText,
  isValidGroupChatName,
} from '../../core/services/groupChatRules.js';
import {
  GroupChatActionError,
  type GroupChatActionRefusal,
  type GroupChatService,
} from '../../core/services/groupChatService.js';
import { noStore, perPlayerLimit, teamPlayerResponse } from './teamRoutes.js';

// Schémas du contrat (docs/api-reference.md, « Discussions de groupe », « Schémas Zod »).
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const distinctIds = (min: number, max: number) =>
  z.array(identifier).min(min).max(max).refine(hasDistinctPlayerIds);

const groupParams = z.object({ groupId: identifier });
// Puis `isValidGroupChatCreationSelection` (service) : son propre identifiant donne le même 400.
const createGroupBody = z.strictObject({
  clientGroupId: identifier,
  // Facultatif : absent ou `null`, le groupe est créé sans nom.
  name: z.string().trim().refine(isValidGroupChatName).nullable().default(null),
  memberIds: distinctIds(GROUP_CHAT_MIN_INITIAL_FRIENDS, GROUP_CHAT_MAX_INITIAL_FRIENDS),
});
const renameGroupBody = z.strictObject({ name: z.string().trim().refine(isValidGroupChatName) });
// Puis `isValidGroupChatAddition` (service) : son propre identifiant donne le même 400.
const addMembersBody = z.strictObject({
  playerIds: distinctIds(GROUP_CHAT_MIN_ADDITIONS, GROUP_CHAT_MAX_ADDITIONS),
});
const messagesQuery = z.strictObject({
  before: identifier.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(GROUP_CHAT_PAGE_MIN_LIMIT)
    .max(GROUP_CHAT_PAGE_MAX_LIMIT)
    .default(GROUP_CHAT_PAGE_DEFAULT_LIMIT),
});
const sendMessageBody = z.strictObject({
  clientMessageId: identifier,
  text: z.string().trim().refine(isValidGroupChatMessageText),
});
const readStateBody = z.strictObject({ through: identifier });

/** Corps de 8 Kio au plus, sauf l'envoi d'un message. */
export const GROUP_CHAT_BODY_LIMIT = 8 * 1024;
/** Envoi d'un message : 16 Kio, de la marge pour un texte de 2 000 caractères échappés en JSON. */
export const GROUP_CHAT_MESSAGE_BODY_LIMIT = 16 * 1024;

const NAME_RANGE = `de ${GROUP_CHAT_NAME_MIN_LENGTH} à ${GROUP_CHAT_NAME_MAX_LENGTH} caractères`;

/** Le `:groupId` est contrôlé en premier sur chaque route qui en porte un. */
export const INVALID_GROUP_ID = 'Identifiant de discussion invalide.';
const INVALID_CREATION =
  `Choisis un nom ${NAME_RANGE} et de ${GROUP_CHAT_MIN_INITIAL_FRIENDS} à ${GROUP_CHAT_MAX_INITIAL_FRIENDS} amis.`;
const INVALID_NAME = `Le nom du groupe doit contenir ${NAME_RANGE}.`;
const INVALID_ADDITION = `Choisis de ${GROUP_CHAT_MIN_ADDITIONS} à ${GROUP_CHAT_MAX_ADDITIONS} amis à ajouter.`;
const INVALID_PAGE = 'Paramètres de discussion invalides.';
// Texte du contrat et de la messagerie 1 à 1, avec une espace ordinaire dans « 2 000 ».
const INVALID_MESSAGE = 'Le message doit contenir entre 1 et 2 000 caractères.';
const INVALID_READ_MARK = 'Repère de lecture invalide.';

/** Réponse d'un refus : `{ error }` sans code, au tutoiement. */
export interface GroupChatErrorReply {
  status: number;
  error: string;
}

/** Refus du service et leur réponse (tableau « Messages d'erreur » du contrat). */
export const GROUP_CHAT_REFUSAL_REPLIES: Readonly<Record<GroupChatActionRefusal, GroupChatErrorReply>> = {
  'invalid-creation': { status: 400, error: INVALID_CREATION },
  'invalid-name': { status: 400, error: INVALID_NAME },
  'invalid-addition': { status: 400, error: INVALID_ADDITION },
  'invalid-page': { status: 400, error: INVALID_PAGE },
  'invalid-message': { status: 400, error: INVALID_MESSAGE },
  'creation-conflict': { status: 409, error: 'Cette création est déjà associée à un autre groupe.' },
  'player-not-found': { status: 404, error: 'Joueur introuvable.' },
  'not-mutual-friend': { status: 403, error: 'Il faut vous suivre mutuellement pour ajouter ce joueur.' },
  'creator-group-limit': {
    status: 409,
    error: `Tu fais déjà partie de ${GROUP_CHAT_MAX_GROUPS_PER_PLAYER} groupes.`,
  },
  'member-group-limit': {
    status: 409,
    error: `Un des joueurs choisis fait déjà partie de ${GROUP_CHAT_MAX_GROUPS_PER_PLAYER} groupes.`,
  },
  'group-not-found': { status: 404, error: 'Discussion introuvable.' },
  'group-full': { status: 409, error: 'Ce groupe est complet.' },
  'message-conflict': { status: 409, error: 'Cet envoi est déjà associé à un autre message.' },
  'message-not-found': { status: 404, error: 'Message introuvable dans la discussion.' },
};

/** Traduit un refus du service ; toute autre erreur remonte (500). */
export function sendGroupChatRefusal(reply: FastifyReply, error: unknown) {
  if (!(error instanceof GroupChatActionError)) throw error;
  const { status, error: message } = GROUP_CHAT_REFUSAL_REPLIES[error.refusal];
  return reply.code(status).send({ error: message });
}

/** Joueur réduit : auteur ou cible d'un message, aperçu des membres. */
function groupChatPlayerResponse(player: GroupChatPlayer) {
  return { id: player.id, username: player.username, avatarUrl: player.avatarUrl, equippedFrame: player.equippedFrame };
}

/** Message ou événement : mêmes champs pour tous les types, recopiés un par un. */
export function groupChatMessageResponse(message: GroupChatMessage) {
  return {
    id: message.id,
    type: message.type,
    sender: groupChatPlayerResponse(message.sender),
    target: message.target ? groupChatPlayerResponse(message.target) : null,
    text: message.text,
    createdAt: message.createdAt.toISOString(),
  };
}

function groupChatSummaryResponse(summary: GroupChatSummary) {
  return {
    id: summary.id,
    name: summary.name,
    memberCount: summary.memberCount,
    members: summary.members.map(groupChatPlayerResponse),
    lastMessage: summary.lastMessage ? groupChatMessageResponse(summary.lastMessage) : null,
    unreadCount: summary.unreadCount,
  };
}

function groupChatDetailsResponse(details: GroupChatDetails) {
  return {
    id: details.id,
    name: details.name,
    createdAt: details.createdAt.toISOString(),
    members: details.members.map((member) => ({
      player: teamPlayerResponse(member.player),
      joinedAt: member.joinedAt.toISOString(),
      isMe: member.isMe,
    })),
  };
}

/**
 * Amis réciproques et discussions de groupe (groupes, membres et messages), contrat dans
 * docs/api-reference.md (« Discussions de groupe »). Le joueur est toujours celui du jeton.
 * Chaque route : `Cache-Control: no-store` dès `onRequest` (erreurs comprises), `authenticate`,
 * puis le limiteur par joueur des écritures, puis le contrôle du `:groupId` avant le corps ou
 * la requête. Le compte global des non-lus (`groupUnreadCount`) est servi par
 * `GET /api/messages/unread-count`, dans friendMessagesRoutes.ts.
 */
export function registerGroupChatRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  groupChats: GroupChatService,
): void {
  const readOptions = { onRequest: noStore, preHandler: authenticate };
  const bodyOptions = { ...readOptions, bodyLimit: GROUP_CHAT_BODY_LIMIT };
  const limitedOptions = (max: number, timeWindow: '1 minute' | '1 hour') => ({
    ...bodyOptions,
    config: perPlayerLimit(max, timeWindow),
  });

  // Route fixe : le routeur de Fastify la préfère à `/api/friends/:id`, quel que soit l'ordre.
  app.get('/api/friends/mutual', readOptions, async (req) => {
    const friends = await groupChats.mutualFriends(req.user.sub);
    return { friends: friends.map(teamPlayerResponse) };
  });

  app.get('/api/group-chats', readOptions, async (req) => {
    const groups = await groupChats.listGroups(req.user.sub);
    return { groups: groups.map(groupChatSummaryResponse) };
  });

  app.post('/api/group-chats', limitedOptions(10, '1 hour'), async (req, reply) => {
    const body = createGroupBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_CREATION });
    try {
      const group = await groupChats.create(req.user.sub, body.data);
      return reply.code(201).send({ group: groupChatDetailsResponse(group) });
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  app.get('/api/group-chats/:groupId', readOptions, async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    try {
      const group = await groupChats.details(req.user.sub, params.data.groupId);
      return { group: groupChatDetailsResponse(group) };
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  app.put('/api/group-chats/:groupId/name', limitedOptions(20, '1 hour'), async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    const body = renameGroupBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_NAME });
    try {
      await groupChats.rename(req.user.sub, params.data.groupId, body.data.name);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  app.post('/api/group-chats/:groupId/members', limitedOptions(30, '1 hour'), async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    const body = addMembersBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_ADDITION });
    try {
      await groupChats.addMembers(req.user.sub, params.data.groupId, body.data.playerIds);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  // Sans corps : un corps envoyé quand même est ignoré (8 Kio au plus, comme les autres).
  app.delete('/api/group-chats/:groupId/members/me', bodyOptions, async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    try {
      await groupChats.leave(req.user.sub, params.data.groupId);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  // Sans débit : la discussion ouverte relit la page la plus récente toutes les 5 s.
  app.get('/api/group-chats/:groupId/messages', readOptions, async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    const query = messagesQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: INVALID_PAGE });
    try {
      const page = await groupChats.messages(req.user.sub, params.data.groupId, query.data);
      return { messages: page.messages.map(groupChatMessageResponse), nextCursor: page.nextCursor };
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  app.post(
    '/api/group-chats/:groupId/messages',
    { ...limitedOptions(60, '1 minute'), bodyLimit: GROUP_CHAT_MESSAGE_BODY_LIMIT },
    async (req, reply) => {
      const params = groupParams.safeParse(req.params);
      if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
      const body = sendMessageBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: INVALID_MESSAGE });
      try {
        const message = await groupChats.send(req.user.sub, params.data.groupId, body.data);
        return reply.code(201).send({ message: groupChatMessageResponse(message) });
      } catch (error) {
        return sendGroupChatRefusal(reply, error);
      }
    },
  );

  // Sans débit : l'application l'envoie quand le bas de la discussion est visible.
  app.put('/api/group-chats/:groupId/read-state', bodyOptions, async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    const body = readStateBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_READ_MARK });
    try {
      await groupChats.markRead(req.user.sub, params.data.groupId, body.data.through);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });
}
