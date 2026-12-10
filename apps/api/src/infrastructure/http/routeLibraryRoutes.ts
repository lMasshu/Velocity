import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_TYPES, type CoordinatePair } from '../../core/entities/activity.js';
import {
  isLibrarySport,
  ROUTE_DEFAULT_RADIUS_KM,
  ROUTE_DEFAULT_SORT,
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

/** Liste blanche : aucun champ ajouté plus tard au cœur n'est exposé par accident. */
function routeResponse(route: PublishedRoute) {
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
  };
}

export function registerRouteLibraryRoutes(
  app: FastifyInstance,
  authenticate: preHandlerHookHandler,
  routeLibrary: RouteLibraryService,
): void {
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
        ...routeResponse(route),
        distanceFromOriginMeters: route.distanceFromOriginMeters,
      })),
    };
  });

  app.get('/api/routes/:id', { preHandler: authenticate }, async (req, reply) => {
    const parsed = routeParams.safeParse(req.params);
    const route = parsed.success ? await routeLibrary.getRoute(parsed.data.id) : null;
    if (!route) return reply.status(404).send({ error: 'Parcours introuvable.' });
    return routeResponse(route);
  });
}
