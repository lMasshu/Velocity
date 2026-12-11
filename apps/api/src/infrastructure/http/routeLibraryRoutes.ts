import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES, type Activity, type CoordinatePair } from '../../core/entities/activity.js';
import { TRACK_MASK_METERS } from '../../core/entities/player.js';
import type { IActivityRepository } from '../../core/ports/activityRepository.js';
import type { IPlayerRepository } from '../../core/ports/playerRepository.js';
import {
  isLibrarySport,
  ROUTE_DEFAULT_RADIUS_KM,
  ROUTE_DEFAULT_SORT,
  ROUTE_NAME_MAX_LENGTH,
  ROUTE_NAME_MIN_LENGTH,
  ROUTE_PUBLISH_MAX_PER_PLAYER,
  ROUTE_RADIUS_KM,
  ROUTE_SORTS,
  trackLengthMeters,
  type PublishedRoute,
  type RouteLibraryService,
} from '../../core/services/routeLibrary.js';

const listQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce
    .number()
    .refine((value) => (ROUTE_RADIUS_KM as readonly number[]).includes(value))
    .default(ROUTE_DEFAULT_RADIUS_KM),
  sport: z.enum(ACTIVITY_TYPES).refine(isLibrarySport).optional(),
  sort: z.enum(ROUTE_SORTS).default(ROUTE_DEFAULT_SORT),
});
const routeParams = z.object({ id: z.string().uuid() });
const activityParams = z.object({ id: z.string().uuid() });
/**
 * Rayon de la fenêtre de publication, facultatif : « Aucun » (0) ou celui des parcours
 * communautaires de l'auteur (#213), seuls acceptés par le cœur. Lu en chiffres seulement :
 * une conversion directe lirait `?maskMeters=` (chaîne vide) comme 0, soit aucun masquage.
 */
const previewQuery = z.object({
  maskMeters: z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number)
    .pipe(z.literal(TRACK_MASK_METERS))
    .optional(),
});
/** Le nom est vérifié par le cœur (`normalizeRouteName`) ; ici, seulement borné. */
const publishBody = z.object({
  activityId: z.string().uuid(),
  name: z.string().max(500),
  maskMeters: z.literal(TRACK_MASK_METERS).optional(),
});

const ACTIVITY_NOT_FOUND = { error: 'Sortie introuvable.' };
const ROUTE_NOT_FOUND = { error: 'Parcours introuvable.' };
const NOT_ELIGIBLE = {
  code: 'ROUTE_NOT_ELIGIBLE',
  error: 'Seule une sortie GPS d’au moins 1 km, hors natation, peut devenir un parcours.',
};
/** Refus d'une publication masquée, affiché sous l'aperçu : seul « Aucun » reste possible (#213). */
const TOO_SHORT = {
  code: 'ROUTE_TOO_SHORT_VISIBLE',
  error:
    'Une fois le départ et l’arrivée masqués, il resterait moins de 200 m de tracé visible. Choisis « Aucun » ci-dessus pour publier le tracé entier.',
};
/** Même refus pour une APK antérieure à #210 : sa fenêtre ne propose aucune distance à changer. */
const TOO_SHORT_WITHOUT_CHOICE = {
  code: 'ROUTE_TOO_SHORT_VISIBLE',
  error:
    'Une fois le départ et l’arrivée masqués, il resterait moins de 200 m de tracé visible : cette sortie ne peut pas être publiée.',
};
const tooShort = (maskMeters: number | undefined) =>
  maskMeters === undefined ? TOO_SHORT_WITHOUT_CHOICE : TOO_SHORT;
/** « 200 m », « 500 m » ou « 1 km ». */
const distanceLabel = (meters: number) => (meters >= 1000 ? `${meters / 1000} km` : `${meters} m`);
/**
 * Rayon refusé (#213), plus grand que celui de la carte : une APK de #210 qui propose encore
 * toutes les distances, ou une carte réduite depuis un autre appareil pendant que la fenêtre
 * était ouverte.
 */
const maskChanged = (maskMeters: number) => ({
  code: 'ROUTE_MASK_CHANGED',
  error: `Un parcours publié cache ${distanceLabel(maskMeters)} autour du départ et de l’arrivée (la distance de ta carte, 200 m au moins), ou rien avec « Aucun ». Rouvre la fenêtre de publication, ou mets à jour l’application si elle propose d’autres distances.`,
});
const alreadyPublished = (routeId: string) => ({
  code: 'ROUTE_ALREADY_PUBLISHED',
  error: 'Cette sortie est déjà publiée dans la bibliothèque.',
  routeId,
});

/** Plus long morceau visible : un client antérieur à #120 ne dessine qu'une seule ligne. */
function longestPiece(trace: CoordinatePair[][]): CoordinatePair[] {
  let longest: CoordinatePair[] = [];
  let longestMeters = -1;
  for (const piece of trace) {
    const meters = trackLengthMeters(piece);
    if (meters > longestMeters) {
      longest = piece;
      longestMeters = meters;
    }
  }
  return longest;
}

/**
 * Liste blanche : aucun champ ajouté plus tard au cœur n'est exposé par accident. L'auteur
 * d'un parcours publié n'est jamais renvoyé : seul lui-même lit `mine: true`.
 */
function routeResponse(route: PublishedRoute, viewerId: string) {
  return {
    id: route.id,
    activityType: route.activityType,
    name: route.name,
    source: route.source,
    trace: route.trace,
    coordinates: longestPiece(route.trace),
    distanceMeters: route.distanceMeters,
    elevationGainMeters: route.elevationGainMeters,
    medianDurationSeconds: route.medianDurationSeconds,
    isLoop: route.isLoop,
    playerCount: route.playerCount,
    completionCount: route.completionCount,
    difficulty: route.difficulty,
    mine: route.publisherId === viewerId,
  };
}

export interface RouteLibraryRoutesOptions {
  routeLibrary: RouteLibraryService;
  /** Sorties du joueur connecté, pour les publier (#203). */
  activities: Pick<IActivityRepository, 'findById'>;
  /** Réglage de la carte de l'auteur, pour l'aperçu de ce que verront les autres joueurs. */
  players: Pick<IPlayerRepository, 'findById'>;
}

export function registerRouteLibraryRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  { routeLibrary, activities, players }: RouteLibraryRoutesOptions,
): void {
  /** Sortie du joueur connecté ; celle d'un autre joueur est introuvable, comme une inconnue. */
  const ownActivity = async (id: string, playerId: string): Promise<Activity | null> => {
    const activity = await activities.findById(id);
    return activity && activity.playerId === playerId ? activity : null;
  };

  app.get('/api/routes', { preHandler: authenticate }, async (req, reply) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return reply.status(400).send({ error: 'Position, rayon, sport ou tri invalide.' });
    const { lat, lng, radiusKm, sport, sort } = parsed.data;
    const routes = await routeLibrary.listNearby({
      origin: { latitude: lat, longitude: lng },
      radiusKm,
      sport: sport && isLibrarySport(sport) ? sport : null,
      sort,
    });
    return {
      routes: routes.map((route) => ({
        ...routeResponse(route, req.user.sub),
        distanceFromOriginMeters: route.distanceFromOriginMeters,
      })),
    };
  });

  app.get('/api/routes/:id', { preHandler: authenticate }, async (req, reply) => {
    const parsed = routeParams.safeParse(req.params);
    const route = parsed.success ? await routeLibrary.getRoute(parsed.data.id) : null;
    if (!route) return reply.status(404).send(ROUTE_NOT_FOUND);
    return routeResponse(route, req.user.sub);
  });

  // Ce que verront les autres joueurs si l'auteur publie la sortie avec ce rayon, calculé
  // par le serveur : la graine du masquage ne quitte jamais l'API.
  app.get('/api/activities/:id/route-preview', { preHandler: authenticate }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = previewQuery.safeParse(req.query);
    if (!query.success) {
      return reply.status(400).send({
        error: `Distance masquée invalide : choisir parmi ${TRACK_MASK_METERS.join(', ')} m.`,
      });
    }
    const { maskMeters } = query.data;
    const parsed = activityParams.safeParse(req.params);
    const [activity, author] = parsed.success
      ? await Promise.all([ownActivity(parsed.data.id, req.user.sub), players.findById(req.user.sub)])
      : [null, null];
    // Sans réglage lu, la publication elle-même échouerait (`author-not-found`).
    if (!activity || !author?.trackPrivacy) return reply.status(404).send(ACTIVITY_NOT_FOUND);

    const preview = await routeLibrary.previewPublication(activity, author.trackPrivacy, maskMeters);
    switch (preview.status) {
      case 'ready':
        return { trace: preview.trace };
      case 'not-eligible':
        return reply.status(422).send(NOT_ELIGIBLE);
      case 'already-published':
        return reply.status(409).send(alreadyPublished(preview.routeId));
      case 'too-short':
        return reply.status(422).send(tooShort(maskMeters));
      case 'mask-changed':
        return reply.status(409).send(maskChanged(preview.maskMeters));
    }
  });

  app.post(
    '/api/routes',
    { preHandler: authenticate, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const parsed = publishBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Sortie, nom du parcours ou distance masquée invalide.' });
      }
      const { activityId, name, maskMeters } = parsed.data;
      const [activity, author] = await Promise.all([
        ownActivity(activityId, req.user.sub),
        players.findById(req.user.sub),
      ]);
      // Sans réglage lu, la publication échouerait de toute façon (`author-not-found`).
      if (!activity || !author?.trackPrivacy) return reply.status(404).send(ACTIVITY_NOT_FOUND);

      const outcome = await routeLibrary.publish(activity, name, author.trackPrivacy, maskMeters);
      return sendPublishOutcome(reply, outcome, maskMeters);
    },
  );

  app.delete('/api/routes/:id', { preHandler: authenticate }, async (req, reply) => {
    const parsed = routeParams.safeParse(req.params);
    // Un parcours d'un autre joueur est introuvable : le retrait ne dit rien de son auteur.
    const removed = parsed.success && (await routeLibrary.removePublishedRoute(parsed.data.id, req.user.sub));
    if (!removed) return reply.status(404).send(ROUTE_NOT_FOUND);
    return reply.status(204).send();
  });
}

function sendPublishOutcome(
  reply: FastifyReply,
  outcome: Awaited<ReturnType<RouteLibraryService['publish']>>,
  maskMeters: number | undefined,
) {
  switch (outcome.status) {
    case 'published':
      return reply.status(201).send({ id: outcome.routeId });
    case 'already-published':
      return reply.status(409).send(alreadyPublished(outcome.routeId));
    case 'limit-reached':
      return reply.status(409).send({
        code: 'ROUTE_PUBLISH_LIMIT',
        error: `Tu as publié ${ROUTE_PUBLISH_MAX_PER_PLAYER} parcours, le maximum : retires-en un pour en publier un autre.`,
      });
    case 'invalid-name':
      return reply.status(400).send({
        code: 'INVALID_ROUTE_NAME',
        error: `Le nom doit compter de ${ROUTE_NAME_MIN_LENGTH} à ${ROUTE_NAME_MAX_LENGTH} caractères, dont au moins une lettre ou un chiffre, sans caractère invisible.`,
      });
    case 'not-eligible':
      return reply.status(422).send(NOT_ELIGIBLE);
    case 'too-short':
      return reply.status(422).send(tooShort(maskMeters));
    case 'author-not-found':
      return reply.status(404).send(ACTIVITY_NOT_FOUND);
    case 'mask-changed':
      return reply.status(409).send(maskChanged(outcome.maskMeters));
  }
}
