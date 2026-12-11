import { randomUUID } from 'node:crypto';
import type { ActivityType, CoordinatePair } from '../../../core/entities/activity.js';
import type { LibraryRoute, NearbyLibraryRoute } from '../../../core/entities/libraryRoute.js';
import { activeAccountRestriction } from '../../../core/entities/player.js';
import type { IPlayerRepository } from '../../../core/ports/playerRepository.js';
import type {
  ActivityPublication,
  AssignActivityInput,
  FounderMask,
  ImportedRouteInput,
  NearbyRoutesQuery,
  PublicTraceRefresh,
  PublicTraceRefreshResult,
  PublishRouteInput,
  PublishRouteResult,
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
  /** Tracé exact, allégé : seulement pour le rattachement. */
  coordinates: CoordinatePair[];
  isLoop: boolean;
  /** Joueur de la sortie qui a créé le parcours, `null` pour un itinéraire importé. */
  founderId: string | null;
  /**
   * Auteur et sortie d'un parcours publié (#203), qui n'a aucun passage, et rayon appliqué :
   * 0 pour un tracé publié en entier, sinon celui de ses parcours communautaires, qui suit
   * le réglage de sa carte (#213).
   */
  publication: { publisherId: string; activityId: string; maskMeters: number } | null;
  /**
   * Tracé public, entier pour un itinéraire importé (sans rayon ni version) ; `null` s'il
   * reste à calculer.
   */
  publicTrace: { pieces: CoordinatePair[][]; maskMeters: number | null; maskVersion: number | null } | null;
  /** Valeurs d'un parcours sans passage : importé, ou publié par son auteur. */
  fixed?: { distanceMeters: number; elevationGainMeters: number; durationSeconds: number };
  completions: Completion[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

function toRoute(stored: StoredRoute): LibraryRoute {
  const { completions, fixed } = stored;
  const medianOf = (pick: (completion: Completion) => number) =>
    fixed ? 0 : median(completions.map(pick));
  const publisherId = stored.publication?.publisherId ?? null;
  return {
    id: stored.id,
    activityType: stored.activityType,
    name: stored.name,
    source: stored.importRef !== null ? 'imported' : publisherId !== null ? 'published' : 'community',
    publisherId,
    trace: structuredClone(stored.publicTrace?.pieces ?? []),
    distanceMeters: fixed?.distanceMeters ?? medianOf((c) => c.distanceMeters),
    elevationGainMeters: fixed?.elevationGainMeters ?? medianOf((c) => c.elevationGainMeters),
    medianDurationSeconds: fixed?.durationSeconds ?? medianOf((c) => c.durationSeconds),
    isLoop: stored.isLoop,
    playerCount: new Set(completions.map((c) => c.playerId)).size,
    completionCount: completions.length,
  };
}

const startOf = (route: StoredRoute) => route.coordinates[0];
const endOf = (route: StoredRoute) => route.coordinates[route.coordinates.length - 1];
/** Premier point visible, d'où se mesure la distance ; `null` si le parcours n'est pas montré. */
const visibleStartOf = (route: StoredRoute): CoordinatePair | null => route.publicTrace?.pieces[0]?.[0] ?? null;

export class InMemoryRouteLibraryRepository implements RouteLibraryRepository {
  private readonly routes = new Map<string, StoredRoute>();
  private readonly assigned = new Set<string>();

  /** Sans dépôt de joueurs, tout auteur est inconnu (voir `publicRouteTrace`). */
  constructor(private readonly players?: Pick<IPlayerRepository, 'findById'>) {}

  private async founderMask(playerId: string | null): Promise<FounderMask | null> {
    if (!playerId || !this.players) return null;
    const privacy = (await this.players.findById(playerId))?.trackPrivacy;
    return privacy ? { maskMeters: privacy.maskMeters, seed: privacy.seed } : null;
  }

  /** Même règle que `openToPlayersSql` : le parcours publié d'un compte sanctionné est caché. */
  private async isOpen(route: LibraryRoute, minPlayers: number): Promise<boolean> {
    if (!isPublishedRoute(route, minPlayers)) return false;
    if (route.publisherId === null || !this.players) return true;
    const publisher = await this.players.findById(route.publisherId);
    return !publisher || activeAccountRestriction(publisher) === null;
  }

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
          route.publication === null &&
          metersBetween(startOf(route), start) <= endpointToleranceMeters &&
          metersBetween(endOf(route), end) <= endpointToleranceMeters,
      )
      .map((route) => ({
        id: route.id,
        coordinates: structuredClone(route.coordinates),
        distanceMeters: toRoute(route).distanceMeters,
      }));
    const chosen = choose(candidates);
    let route = chosen ? this.routes.get(chosen) : undefined;
    const outcome: RouteAssignment = route ? 'joined' : 'created';
    if (!route) {
      const created = newRoute(await this.founderMask(activity.playerId));
      route = {
        id: randomUUID(),
        activityType: activity.activityType,
        name: null,
        importRef: null,
        coordinates: structuredClone(created.coordinates),
        isLoop: created.isLoop,
        founderId: activity.playerId,
        publication: null,
        publicTrace: structuredClone(created.publicTrace),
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
      founderId: null,
      publication: null,
      publicTrace: { pieces: [structuredClone(input.coordinates)], maskMeters: null, maskVersion: null },
      fixed: {
        distanceMeters: Math.round(input.distanceMeters),
        elevationGainMeters: Math.round(input.elevationGainMeters),
        durationSeconds: 0,
      },
      completions: [],
    });
    return 'created';
  }

  /** Mêmes contrôles et même ordre que `publishRoute` de `pgRouteLibraryRepo.ts`. */
  async publishRoute({ activity, name, measures, maxPerPlayer, build }: PublishRouteInput): Promise<PublishRouteResult> {
    const stored = [...this.routes.values()];
    const existing = stored.find((route) => route.publication?.activityId === activity.id);
    if (existing) return { status: 'already-published', routeId: existing.id };
    const published = stored.filter((route) => route.publication?.publisherId === activity.playerId).length;
    if (published >= maxPerPlayer) return { status: 'limit-reached' };

    const founder = await this.founderMask(activity.playerId);
    if (!founder) return { status: 'author-not-found' };
    const draft = build(founder);
    if (!draft) return { status: 'too-short' };

    const id = randomUUID();
    this.routes.set(id, {
      id,
      activityType: activity.activityType,
      name,
      importRef: null,
      coordinates: structuredClone(draft.coordinates),
      isLoop: draft.isLoop,
      founderId: activity.playerId,
      publication: {
        publisherId: activity.playerId,
        activityId: activity.id,
        maskMeters: draft.publicTrace.maskMeters,
      },
      publicTrace: structuredClone(draft.publicTrace),
      fixed: { ...measures },
      completions: [],
    });
    return { status: 'published', routeId: id };
  }

  async findPublication(activityId: string): Promise<ActivityPublication | null> {
    const route = [...this.routes.values()].find((stored) => stored.publication?.activityId === activityId);
    return route ? { routeId: route.id, name: route.name ?? '', shown: visibleStartOf(route) !== null } : null;
  }

  async removePublishedRoute(routeId: string, publisherId: string): Promise<boolean> {
    const route = this.routes.get(routeId);
    if (!route || route.publication?.publisherId !== publisherId) return false;
    return this.routes.delete(routeId);
  }

  async findNearby(query: NearbyRoutesQuery): Promise<NearbyLibraryRoute[]> {
    const origin: CoordinatePair = [query.origin.longitude, query.origin.latitude];
    const shown: NearbyLibraryRoute[] = [];
    for (const stored of this.routes.values()) {
      const visibleStart = visibleStartOf(stored);
      if (!visibleStart) continue;
      const route = { ...toRoute(stored), distanceFromOriginMeters: Math.round(metersBetween(origin, visibleStart)) };
      if (
        query.sports.includes(route.activityType) &&
        route.distanceFromOriginMeters <= query.radiusMeters &&
        (await this.isOpen(route, query.minPlayers))
      ) {
        shown.push(route);
      }
    }
    return shown.sort(COMPARE[query.sort]).slice(0, query.limit);
  }

  async findPublished(id: string, minPlayers: number): Promise<LibraryRoute | null> {
    const stored = this.routes.get(id);
    if (!stored || !visibleStartOf(stored)) return null;
    const route = toRoute(stored);
    return (await this.isOpen(route, minPlayers)) ? route : null;
  }

  /** Même règle que `refreshBatch` de `pgRouteLibraryRepo.ts`, sans lots : la mémoire n'a pas de verrou. */
  async refreshPublicTraces({
    minMaskMeters,
    maskVersion,
    founderId,
    compute,
  }: PublicTraceRefresh): Promise<PublicTraceRefreshResult> {
    const result: PublicTraceRefreshResult = { refreshed: 0, failures: [] };
    const routes = [...this.routes.values()]
      .filter((route) => route.importRef === null)
      .filter((route) => founderId === null || route.founderId === founderId)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    for (const route of routes) {
      const founder = await this.founderMask(route.founderId);
      const entire = route.publication?.maskMeters === 0;
      const expected = founder === null ? null : entire ? 0 : Math.max(minMaskMeters, founder.maskMeters);
      const outdated =
        route.publicTrace === null ||
        route.publicTrace.maskVersion !== maskVersion ||
        (expected !== null && route.publicTrace.maskMeters !== expected);
      if (!outdated) continue;
      try {
        const computed = compute({ id: route.id, coordinates: structuredClone(route.coordinates), founder, entire });
        route.publicTrace = structuredClone(computed);
        if (route.publication) route.publication.maskMeters = computed.maskMeters;
        result.refreshed += 1;
      } catch (error) {
        result.failures.push({ routeId: route.id, error });
      }
    }
    return result;
  }

  /** Aucun parcours d'une API antérieure en mémoire. */
  async completeLegacyRoutes(): Promise<void> {}

  /** Les sorties en mémoire sont rattachées dès leur enregistrement : rien à rattraper. */
  async findUnassignedActivities(): Promise<RouteActivity[]> {
    return [];
  }
}
