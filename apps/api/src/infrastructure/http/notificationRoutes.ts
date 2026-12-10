import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import {
  NOTIFICATIONS_DEFAULT_LIMIT,
  NOTIFICATIONS_MAX_LIMIT,
  NotificationService,
} from '../../core/services/notificationService.js';
import { firstIssue } from './commonSchemas.js';

const notificationsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit doit être un entier')
    .min(1, 'limit doit être au moins 1')
    .max(NOTIFICATIONS_MAX_LIMIT, `limit vaut au plus ${NOTIFICATIONS_MAX_LIMIT}`)
    .optional()
    .default(NOTIFICATIONS_DEFAULT_LIMIT),
});

const notificationReadStateSchema = z.object({
  /** Absent = toutes celles que le joueur voit (auteur restreint exclu, voir INotificationRepository). */
  ids: z.array(z.uuid('Identifiant de notification invalide')).max(100).optional(),
  read: z.boolean({ error: 'read doit valoir true ou false' }),
});

/** Notifications du joueur connecté. */
export function registerNotificationRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  notificationService: NotificationService,
): void {
  // 3 ter. Notifications du joueur connecté (la plus récente en premier)
  app.get('/api/notifications', { preHandler: authenticate }, async (req, reply) => {
    const parsed = notificationsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const { notifications, unreadCount } = await notificationService.inbox(
      req.user.sub,
      parsed.data.limit,
    );
    return {
      unreadCount,
      notifications: notifications.map((notification) => {
        if (notification.type !== 'follow') return notification;
        const { actor, ...follow } = notification;
        return {
          ...follow,
          actor: {
            id: actor.id,
            username: actor.username,
            level: actor.level,
            avatarUrl: actor.avatarUrl ?? null,
          },
        };
      }),
    };
  });

  app.put('/api/notifications/read-state', { preHandler: authenticate }, async (req, reply) => {
    const parsed = notificationReadStateSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const unreadCount = await notificationService.setRead(
      req.user.sub,
      parsed.data.ids,
      parsed.data.read,
    );
    return { unreadCount };
  });
}
