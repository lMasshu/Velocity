import { randomUUID } from 'node:crypto';
import type { ActivityType, CoordinatePair } from '../../../core/entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute } from '../../../core/entities/libraryRoute.js';
import type {
  AssignActivityInput,
  NearbyRoutesQuery,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
} from '../../../core/ports/routeLibraryRepository.js';
import { metersBetween } from '../../../core/services/routeLibrary.js';

interface Completion {
  activityId: string;
  playerId: string;
  distanceMeters: number;
  elevationGainMeters: number;
  durationSeconds: number;
}

interface StoredRoute {
  id: string;
  activityType: ActivityType;
  coordinates: CoordinatePair[];
  isLoop: boolean;
  completions: Completion[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

function toRoute(stored: StoredRoute): LibraryRoute {
  const { completions } = stored;
  return {
    id: stored.id,
    activityType: stored.activityType,
    coordinates: structuredClone(stored.coordinates),
    distanceMeters: median(completions.map((c) => c.distanceMeters)),
    elevationGainMeters: median(completions.map((c) => c.elevationGainMeters)),
    medianDurationSeconds: median(completions.map((c) => c.durationSeconds)),
    isLoop: stored.isLoop,
    playerCount: new Set(completions.map((c) => c.playerId)).size,
    completionCount: completions.length,
  };
}

const startOf = (route: StoredRoute) => route.coordinates[0];
const endOf = (route: StoredRoute) => route.coordinates[route.coordinates.length - 1];

export class InMemoryRouteLibraryRepository implements RouteLibraryRepository {
  private readonly routes = new Map<string, StoredRoute>();
  private readonly assigned = new Set<string>();

  async assignActivity({
    activity,
    endpointToleranceMeters,
    choose,
    newRoute,
  }: AssignActivityInput): Promise<RouteAssignment> {
    if (this.assigned.has(activity.id)) return 'already-assigned';
    const start = activity.coordinates[0];
    const end = activity.coordinates[activity.coordinates.length - 1];
    const candidates = [...this.routes.values()]
      .filter(
        (route) =>
          route.activityType === activity.activityType &&
          metersBetween(startOf(route), start) <= endpointToleranceMeters &&
          metersBetween(endOf(route), end) <= endpointToleranceMeters,
      )
      .map((route) => {
        const { id, coordinates, distanceMeters } = toRoute(route);
        return { id, coordinates, distanceMeters };
      });
    const chosen = choose(candidates);
    let route = chosen ? this.routes.get(chosen) : undefined;
    const outcome: RouteAssignment = route ? 'joined' : 'created';
    if (!route) {
      const created = newRoute();
      route = {
        id: randomUUID(),
        activityType: activity.activityType,
        coordinates: structuredClone(created.coordinates),
        isLoop: created.isLoop,
        completions: [],
      };
      this.routes.set(route.id, route);
    }
    route.completions.push({
      activityId: activity.id,
      playerId: activity.playerId,
      distanceMeters: Math.round(activity.distanceMeters),
      elevationGainMeters: Math.round(activity.elevationGainMeters),
      durationSeconds: Math.round(activity.durationSeconds),
    });
    this.assigned.add(activity.id);
    return outcome;
  }

  async findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]> {
    const origin: CoordinatePair = [query.origin.longitude, query.origin.latitude];
    return [...this.routes.values()]
      .map((stored) => ({
        ...toRoute(stored),
        distanceFromOriginMeters: Math.round(metersBetween(origin, startOf(stored))),
      }))
      .filter(
        (route) =>
          route.playerCount >= query.minPlayers &&
          query.sports.includes(route.activityType) &&
          route.distanceFromOriginMeters <= query.radiusMeters,
      )
      .sort(
        (a, b) =>
          a.distanceFromOriginMeters - b.distanceFromOriginMeters || b.playerCount - a.playerCount,
      )
      .slice(0, query.limit);
  }

  async findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null> {
    const stored = this.routes.get(id);
    if (!stored) return null;
    const route = toRoute(stored);
    return route.playerCount >= minPlayers ? route : null;
  }

  /** Les sorties en mémoire sont rattachées dès leur enregistrement : rien à rattraper. */
  async findUnassignedActivities(): Promise<RouteActivity[]> {
    return [];
  }
}
