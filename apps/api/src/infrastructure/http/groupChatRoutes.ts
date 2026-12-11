import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type {
  GroupChatDetails,
  GroupChatMessage,
  GroupChatPlayer,
  GroupChatReply,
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
import type { MessageSignals } from '../../core/services/messageSignals.js';
import { TYPING_RATE_LIMIT } from './messageEventsRoutes.js';
import {
  EDIT_WINDOW_CLOSED_REPLY,
  MESSAGE_DELETED_REPLY,
  MESSAGE_NOT_FOUND_REPLY,
  REPLY_UNAVAILABLE_REPLY,
} from './messageRefusals.js';
import { noStore, perPlayerLimit, teamPlayerResponse } from './teamRoutes.js';

// Schémas du contrat (docs/api-reference.md, « Discussions de groupe », « Schémas Zod »).
const identifier = z.string().uuid().transform((value) => value.toLowerCase());
const distinctIds = (min: number, max: number) =>
  z.array(identifier).min(min).max(max).refine(hasDistinctPlayerIds);

const groupParams = z.object({ groupId: identifier });
// `:groupId` d'abord (même 400 que les autres routes), puis `:messageId`.
const messageParams = z.object({ groupId: z.string(), messageId: identifier });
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
  // Facultatif : absent ou `null` pour un message qui ne répond à rien.
  replyToId: identifier.nullish().transform((value) => value ?? undefined),
});
const editMessageBody = z.strictObject({ text: z.string().trim().refine(isValidGroupChatMessageText) });
const readStateBody = z.strictObject({ through: identifier });

/** Corps de 8 Kio au plus, sauf l'envoi d'un message. */
export const GROUP_CHAT_BODY_LIMIT = 8 * 1024;
/** Envoi d'un message : 16 Kio, de la marge pour un texte de 2 000 caractères échappés en JSON. */
export const GROUP_CHAT_MESSAGE_BODY_LIMIT = 16 * 1024;

const NAME_RANGE = `de ${GROUP_CHAT_NAME_MIN_LENGTH} à ${GROUP_CHAT_NAME_MAX_LENGTH} caractères`;

/** Le `:groupId` est contrôlé en premier sur chaque route qui en porte un. */
export const INVALID_GROUP_ID = 'Identifiant de discussion invalide.';
/** Puis le `:messageId` des routes de modification et de suppression. */
export const INVALID_MESSAGE_ID = 'Identifiant de message invalide.';
const INVALID_CREATION =
  `Choisis un nom ${NAME_RANGE} et de ${GROUP_CHAT_MIN_INITIAL_FRIENDS} à ${GROUP_CHAT_MAX_INITIAL_FRIENDS} amis.`;
const INVALID_NAME = `Le nom du groupe doit contenir ${NAME_RANGE}.`;
const INVALID_ADDITION = `Choisis de ${GROUP_CHAT_MIN_ADDITIONS} à ${GROUP_CHAT_MAX_ADDITIONS} amis à ajouter.`;
const INVALID_PAGE = 'Paramètres de discussion invalides.';
// Texte du contrat et de la messagerie 1 à 1, avec une espace ordinaire dans « 2 000 ».
const INVALID_MESSAGE = 'Le message doit contenir entre 1 et 2 000 caractères.';
const INVALID_READ_MARK = 'Repère de lecture invalide.';

/**
 * Réponse d'un refus : `{ error }` au tutoiement, plus `code` pour les refus propres à un
 * message (réponse, modification, suppression), communs avec la conversation 1 à 1
 * (`messageRefusals.ts`).
 */
export interface GroupChatErrorReply {
  status: number;
  error: string;
  code?: string;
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
  'own-message-not-found': MESSAGE_NOT_FOUND_REPLY,
  'message-deleted': MESSAGE_DELETED_REPLY,
  'edit-window-closed': EDIT_WINDOW_CLOSED_REPLY,
  'reply-unavailable': REPLY_UNAVAILABLE_REPLY,
};

/** Traduit un refus du service ; toute autre erreur remonte (500). */
export function sendGroupChatRefusal(reply: FastifyReply, error: unknown) {
  if (!(error instanceof GroupChatActionError)) throw error;
  const { status, error: message, code } = GROUP_CHAT_REFUSAL_REPLIES[error.refusal];
  return reply.code(status).send(code === undefined ? { error: message } : { error: message, code });
}

/** Joueur réduit : auteur ou cible d'un message, aperçu des membres. */
function groupChatPlayerResponse(player: GroupChatPlayer) {
  return { id: player.id, username: player.username, avatarUrl: player.avatarUrl, equippedFrame: player.equippedFrame };
}

/** Message cité au-dessus d'une réponse : ni auteur ni texte quand il est indisponible. */
function groupChatReplyResponse(replyTo: GroupChatReply) {
  return {
    id: replyTo.id,
    sender: replyTo.sender ? groupChatPlayerResponse(replyTo.sender) : null,
    text: replyTo.text,
    state: replyTo.state,
  };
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
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    deleted: message.deleted,
    replyTo: message.replyTo ? groupChatReplyResponse(message.replyTo) : null,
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
 * `GET /api/messages/unread-count`, dans friendMessagesRoutes.ts. Chaque écriture réussie publie
 * son signal en temps réel (`signals`) sans l'attendre.
 */
export function registerGroupChatRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  groupChats: GroupChatService,
  signals: MessageSignals,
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
      void signals.groupCreated(group.id, req.user.sub);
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
      void signals.groupChanged(params.data.groupId, req.user.sub);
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
      void signals.membersAdded(params.data.groupId, req.user.sub, body.data.playerIds);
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
      void signals.memberLeft(params.data.groupId, req.user.sub);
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
        void signals.groupChanged(params.data.groupId, req.user.sub);
        return reply.code(201).send({ message: groupChatMessageResponse(message) });
      } catch (error) {
        return sendGroupChatRefusal(reply, error);
      }
    },
  );

  /** `:groupId` puis `:messageId` des routes d'un message, ou la réponse 400 à renvoyer. */
  function messageTarget(reply: FastifyReply, rawParams: unknown) {
    const group = groupParams.safeParse(rawParams);
    if (!group.success) return { refused: reply.code(400).send({ error: INVALID_GROUP_ID }) };
    const params = messageParams.safeParse(rawParams);
    if (!params.success) return { refused: reply.code(400).send({ error: INVALID_MESSAGE_ID }) };
    return { groupId: group.data.groupId, messageId: params.data.messageId };
  }

  // Modification de son propre message : même débit et même taille de corps que l'envoi.
  app.patch(
    '/api/group-chats/:groupId/messages/:messageId',
    { ...limitedOptions(60, '1 minute'), bodyLimit: GROUP_CHAT_MESSAGE_BODY_LIMIT },
    async (req, reply) => {
      const target = messageTarget(reply, req.params);
      if ('refused' in target) return target.refused;
      const body = editMessageBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: INVALID_MESSAGE });
      try {
        const message = await groupChats.editMessage(req.user.sub, target.groupId, target.messageId, body.data.text);
        void signals.groupChanged(target.groupId, req.user.sub);
        return { message: groupChatMessageResponse(message) };
      } catch (error) {
        return sendGroupChatRefusal(reply, error);
      }
    },
  );

  // Suppression pour tout le monde de son propre message, sans corps ; même débit que l'envoi.
  app.delete('/api/group-chats/:groupId/messages/:messageId', limitedOptions(60, '1 minute'), async (req, reply) => {
    const target = messageTarget(reply, req.params);
    if ('refused' in target) return target.refused;
    try {
      await groupChats.deleteMessage(req.user.sub, target.groupId, target.messageId);
      void signals.groupChanged(target.groupId, req.user.sub);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  // Sans débit : l'application l'envoie quand le bas de la discussion est visible.
  app.put('/api/group-chats/:groupId/read-state', bodyOptions, async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    const body = readStateBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: INVALID_READ_MARK });
    try {
      await groupChats.markRead(req.user.sub, params.data.groupId, body.data.through);
      signals.groupRead(req.user.sub, params.data.groupId);
      return reply.code(204).send();
    } catch (error) {
      return sendGroupChatRefusal(reply, error);
    }
  });

  // « En train d'écrire » : mêmes contrôles d'appartenance que l'envoi, rien n'est stocké.
  // Sans corps ; débit par joueur, compteur propre à la route.
  app.post('/api/group-chats/:groupId/typing', limitedOptions(TYPING_RATE_LIMIT, '1 minute'), async (req, reply) => {
    const params = groupParams.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: INVALID_GROUP_ID });
    if (!(await signals.groupTyping(params.data.groupId, req.user.sub))) {
      return sendGroupChatRefusal(reply, new GroupChatActionError('group-not-found'));
    }
    return reply.code(204).send();
  });
}
