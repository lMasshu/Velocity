import { randomUUID } from 'node:crypto';
import type { ActivityType, CoordinatePair } from '../../../core/entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute } from '../../../core/entities/libraryRoute.js';
import type {
  AssignActivityInput,
  ImportedRouteInput,
  NearbyRoutesQuery,
  RouteActivity,
  RouteAssignment,
  RouteLibraryRepository,
  RouteSort,
} from '../../../core/ports/routeLibraryRepository.js';
import { isPublishedRoute, metersBetween } from '../../../core/services/routeLibrary.js';

type Compare = (a: NearbyLibraryRoute, b: NearbyLibraryRoute) => number;
const nearest: Compare = (a, b) => a.distanceFromOriginMeters - b.distanceFromOriginMeters;
/** Même ordre que `ORDER_BY` de `pgRouteLibraryRepo.ts`. */
const COMPARE: Record<RouteSort, Compare> = {
  nearest: (a, b) => nearest(a, b) || b.playerCount - a.playerCount,
  shortest: (a, b) => a.distanceMeters - b.distanceMeters || nearest(a, b),
  longest: (a, b) => b.distanceMeters - a.distanceMeters || nearest(a, b),
  popular: (a, b) =>
    b.playerCount - a.playerCount || b.completionCount - a.completionCount || nearest(a, b),
};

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
  name: string | null;
  importRef: string | null;
  coordinates: CoordinatePair[];
  isLoop: boolean;
  /** Valeurs d'un parcours importé, qui n'a aucun passage. */
  imported?: { distanceMeters: number; elevationGainMeters: number; durationSeconds: number };
  completions: Completion[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

function toRoute(stored: StoredRoute): LibraryRoute {
  const { completions, imported } = stored;
  const medianOf = (pick: (completion: Completion) => number) =>
    imported ? 0 : median(completions.map(pick));
  return {
    id: stored.id,
    activityType: stored.activityType,
    name: stored.name,
    source: stored.importRef === null ? 'community' : 'imported',
    coordinates: structuredClone(stored.coordinates),
    distanceMeters: imported?.distanceMeters ?? medianOf((c) => c.distanceMeters),
    elevationGainMeters: imported?.elevationGainMeters ?? medianOf((c) => c.elevationGainMeters),
    medianDurationSeconds: imported?.durationSeconds ?? medianOf((c) => c.durationSeconds),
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
        name: null,
        importRef: null,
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

  async saveImportedRoute(input: ImportedRouteInput): Promise<'created' | 'exists'> {
    if ([...this.routes.values()].some((route) => route.importRef === input.importRef)) return 'exists';
    const id = randomUUID();
    this.routes.set(id, {
      id,
      activityType: input.activityType,
      name: input.name,
      importRef: input.importRef,
      coordinates: structuredClone(input.coordinates),
      isLoop: input.isLoop,
      imported: {
        distanceMeters: Math.round(input.distanceMeters),
        elevationGainMeters: Math.round(input.elevationGainMeters),
        durationSeconds: 0,
      },
      completions: [],
    });
    return 'created';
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
          isPublishedRoute(route, query.minPlayers) &&
          query.sports.includes(route.activityType) &&
          route.distanceFromOriginMeters <= query.radiusMeters,
      )
      .sort(COMPARE[query.sort])
      .slice(0, query.limit);
  }

  async findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null> {
    const stored = this.routes.get(id);
    if (!stored) return null;
    const route = toRoute(stored);
    return isPublishedRoute(route, minPlayers) ? route : null;
  }

  /** Les sorties en mémoire sont rattachées dès leur enregistrement : rien à rattraper. */
  async findUnassignedActivities(): Promise<RouteActivity[]> {
    return [];
  }
}
