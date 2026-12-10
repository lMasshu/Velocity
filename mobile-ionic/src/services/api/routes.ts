import {
  isLibraryRoute,
  isNearbyLibraryRoute,
  type LibraryRouteDto,
  type NearbyLibraryRouteDto,
  type RouteRadiusKm,
  type RouteSort,
} from "../libraryRoutes";
import type { SportType } from "../activityStats";
import { ActivitiesApi } from "./activities";

export class RoutesApi extends ActivitiesApi {
  /**
   * Parcours publiés dont le départ est à moins de `radiusKm` de ma position,
   * dans l'ordre `sort` (du plus proche au plus lointain par défaut). Sans sport,
   * tous les sports enregistrables.
   */
  async getLibraryRoutes(
    params: {
      latitude: number;
      longitude: number;
      radiusKm: RouteRadiusKm;
      sport: SportType | null;
      sort?: RouteSort;
    },
    signal?: AbortSignal,
  ): Promise<NearbyLibraryRouteDto[]> {
    const query = new URLSearchParams({
      lat: String(params.latitude),
      lng: String(params.longitude),
      radiusKm: String(params.radiusKm),
    });
    if (params.sport) query.set("sport", params.sport);
    if (params.sort) query.set("sort", params.sort);
    const res = await this.authorizedFetch(`/api/routes?${query.toString()}`, {
      method: "GET",
      signal,
    });
    const data: unknown = await res.json();
    const routes =
      typeof data === "object" && data !== null && "routes" in data
        ? data.routes
        : null;
    if (!Array.isArray(routes))
      throw new Error("Données de parcours invalides.");
    // Un parcours incomplet est écarté plutôt que de faire échouer toute la liste.
    return routes.filter(isNearbyLibraryRoute);
  }

  /** Fiche d'un parcours publié. */
  async getLibraryRoute(
    id: string,
    signal?: AbortSignal,
  ): Promise<LibraryRouteDto> {
    const res = await this.authorizedFetch(
      `/api/routes/${encodeURIComponent(id)}`,
      { method: "GET", signal },
    );
    const data: unknown = await res.json();
    if (!isLibraryRoute(data) || data.id !== id)
      throw new Error("Données de parcours invalides.");
    return data;
  }
}
