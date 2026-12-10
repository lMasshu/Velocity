import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { recordingSchema } from './recordingSchema.js';
import { ACTIVITY_TYPES } from '../../core/entities/activity.js';
import { activityGpx, canExportActivityGpx } from '../../core/services/activityGpx.js';
import { PRIVACY_RADII_METERS } from '../../core/services/activitySeries.js';
import type { StravaExports } from '../../core/ports/stravaExports.js';
import {
  ActivityRejectedError,
  ActivityService,
  DuplicateActivityError,
} from '../../core/services/activityService.js';
import type { IActivityRepository } from '../../core/ports/activityRepository.js';
import type { RouteActivity } from '../../core/ports/routeLibraryRepository.js';
import { confirmImportedSwim, type DailyQuestRepository } from '../../core/services/dailyQuest.js';
import type { NotificationService } from '../../core/services/notificationService.js';
import { firstIssue, summaryQuerySchema } from './commonSchemas.js';

const createActivitySchema = z.object({
  clientActivityId: z.string().uuid().optional(),
  activityType: z.enum(ACTIVITY_TYPES),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  durationSeconds: z.number().nonnegative(),
  distanceMeters: z.number().nonnegative(),
  // La base refuse un dénivelé négatif (CHECK) : sans ce contrôle, l'erreur sortait en 500.
  elevationGainMeters: z.number().nonnegative().optional().default(0),
  // Même plafond qu'un enregistrement ; PostGIS exige aussi des coordonnées géographiques valides.
  coordinates: z
    .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
    .max(100_000)
    .optional()
    .default([]),
  recording: recordingSchema.optional(),
  external: z
    .object({
      source: z.enum(['health-connect', 'apple-health']),
      id: z.string().trim().min(1).max(200),
      deviceName: z.string().trim().min(1).max(100).optional(),
    })
    .optional(),
});

const activityParamsSchema = z.object({
  id: z.string().uuid().transform((value) => value.toLowerCase()),
});

/** Rayon à masquer autour du départ et de l'arrivée, parmi ceux proposés au joueur. */
const activityPrivacySchema = z.strictObject({
  privacyRadiusMeters: z.literal(PRIVACY_RADII_METERS),
});

export interface ActivityRoutesOptions {
  activityService: ActivityService;
  activityRepo: IActivityRepository;
  notificationService: NotificationService;
  questRepo: DailyQuestRepository;
  /** Rattache la sortie à la bibliothèque de parcours sans jamais échouer. */
  recordRoute: (activity: RouteActivity) => Promise<void>;
  stravaExports?: StravaExports;
}

/** Enregistrement, lecture, confidentialité et export des sorties du joueur connecté. */
export function registerActivityRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  { activityService, activityRepo, notificationService, questRepo, recordRoute, stravaExports }: ActivityRoutesOptions,
): void {
  // 4. Activity routes (toujours rattachées au joueur du jeton, jamais à un identifiant envoyé par le client)
  app.post(
    '/api/activities',
    { bodyLimit: 32 * 1024 * 1024, preHandler: authenticate },
    async (req, reply) => {
      const parseResult = createActivitySchema.safeParse(req.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          code: 'ACTIVITY_REJECTED',
          error: 'Données de course invalides.',
          details: parseResult.error.format(),
        });
      }

      const body = parseResult.data;

      try {
        const { result, trophies } = await notificationService.withUnlockedTrophies(
          req.user.sub,
          () => activityService.recordActivity({
          playerId: req.user.sub,
          clientActivityId: body.clientActivityId,
          activityType: body.activityType,
          startedAt: new Date(body.startedAt),
          endedAt: new Date(body.endedAt),
          durationSeconds: body.durationSeconds,
          distanceMeters: body.distanceMeters,
          elevationGainMeters: body.elevationGainMeters,
          coordinates: body.coordinates,
          recording: body.recording,
          external: body.external,
          }),
        );

        await notificationService.trophiesUnlocked(req.user.sub, trophies);
        await confirmImportedSwim(questRepo, result.activity, Date.now());
        await recordRoute(result.activity);
        return reply.status(201).send({
          activityId: result.activity.id,
          xpEarned: result.xpEarned,
          newLevel: result.newLevel,
          previousLevel: result.previousLevel,
          levelUp: result.levelUp,
          totalExperience: result.totalExperience,
          distanceMeters: result.activity.distanceMeters,
          durationSeconds: result.activity.durationSeconds,
        });
      } catch (err: unknown) {
        if (err instanceof DuplicateActivityError) {
          if (body.activityType === 'swim' && body.external) {
            const existing = await activityRepo.findByExternalRef(req.user.sub, body.external);
            if (existing) await confirmImportedSwim(questRepo, existing, Date.now());
          }
          return reply.status(409).send({
            error: err.message,
            activityId: err.existingActivityId,
          });
        }
        if (err instanceof ActivityRejectedError) {
          return reply.status(400).send({ code: 'ACTIVITY_REJECTED', error: err.message });
        }
        req.log.error({ err }, 'Activity save failed');
        return reply.status(500).send({ error: 'Impossible d’enregistrer la course pour le moment.' });
      }
    },
  );

  app.get('/api/activities/me', { preHandler: authenticate }, async (req) => {
    const activities = await activityService.getPlayerActivities(req.user.sub);
    return { activities };
  });

  // Statistiques par période : les bornes viennent de l'appli, qui connaît le fuseau
  // horaire du joueur (« semaine en cours » = lundi 00:00 heure locale).
  app.get('/api/activities/me/summary', { preHandler: authenticate }, async (req, reply) => {
    const parsed = summaryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: firstIssue(parsed.error) });
    }
    const activities = await activityService.getPlayerActivitySummaries(
      req.user.sub,
      new Date(parsed.data.from),
      new Date(parsed.data.to),
    );
    return { activities };
  });

  app.get('/api/activities/:id', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const activity = await activityService.getActivityById(id);
    // Le tracé est une donnée personnelle : seul son propriétaire peut le lire.
    if (!activity || activity.playerId !== req.user.sub) {
      return reply.status(404).send({ error: 'Activity not found' });
    }
    return activity;
  });

  // Rayon à masquer aux amis autour du départ et de l'arrivée d'une sortie du joueur : enregistré,
  // mais pas encore appliqué, car les amis ne reçoivent aucune position (#120).
  app.put('/api/activities/:id/privacy', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const params = activityParamsSchema.safeParse(req.params);
    if (!params.success) return reply.status(400).send({ error: 'Identifiant de sortie invalide.' });
    const body = activityPrivacySchema.safeParse(req.body);
    if (!body.success) {
      return reply.status(400).send({
        error: `Rayon de confidentialité invalide (${PRIVACY_RADII_METERS.join(', ')} m).`,
      });
    }

    const { privacyRadiusMeters } = body.data;
    // Le contrôle de propriété se fait dans l'écriture : une sortie d'un autre joueur reste introuvable.
    const updated = await activityService.updatePrivacyRadius(req.user.sub, params.data.id, privacyRadiusMeters);
    if (!updated) return reply.status(404).send({ error: 'Sortie introuvable.' });
    return { privacyRadiusMeters };
  });

  app.get('/api/activities/:id/gpx', { preHandler: authenticate }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const activity = await activityService.getActivityById(id);
    if (!activity || activity.playerId !== req.user.sub) {
      return reply.status(404).send({ error: 'Activity not found' });
    }

    const gpx = activityGpx(activity);
    if (gpx === null) {
      return reply.status(422).send({ error: 'Activity has no exportable GPS track' });
    }

    return reply
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', 'attachment; filename="course.gpx"')
      .type('application/gpx+xml; charset=utf-8')
      .send(gpx);
  });

  app.route({
    method: ['GET', 'POST'],
    url: '/api/activities/:id/strava-export',
    preHandler: authenticate,
    handler: async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const { id } = req.params as { id: string };
      const activity = await activityService.getActivityById(id);
      if (!activity || activity.playerId !== req.user.sub) {
        return reply.code(404).send({ error: 'Activity not found' });
      }
      if (!canExportActivityGpx(activity)) {
        return reply.code(422).send({ error: 'Activity has no exportable GPS track' });
      }
      if (!stravaExports) return reply.code(503).send({ error: 'Strava indisponible.' });
      return req.method === 'POST'
        ? stravaExports.request(activity)
        : stravaExports.status(activity);
    },
  });
}
