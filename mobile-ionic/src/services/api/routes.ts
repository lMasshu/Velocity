import {
  isLibraryRoute,
  isNearbyLibraryRoute,
  isPreviewTrace,
  type LibraryRouteDto,
  type NearbyLibraryRouteDto,
  type RoutePosition,
  type RouteRadiusKm,
  type RouteSort,
} from "../libraryRoutes";
import type { SportType } from "../activityStats";
import type { TrackMaskMeters } from "../trackPrivacy";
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

  /**
   * Tracé que verront les autres joueurs si je publie cette sortie (#203) avec cette
   * distance masquée, celle de ma carte (200 m au moins) ou 0 (#213), calculé par le
   * serveur : la graine du masquage ne quitte jamais l'API. Un refus (sortie non éligible,
   * trop peu de tracé visible, déjà publiée, autre distance que celle de la carte) arrive en
   * `ApiError` avec son code.
   */
  async getRoutePreview(
    activityId: string,
    maskMeters: TrackMaskMeters,
    signal?: AbortSignal,
  ): Promise<RoutePosition[][]> {
    const query = new URLSearchParams({ maskMeters: String(maskMeters) });
    const res = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/route-preview?${query}`,
      { method: "GET", signal },
    );
    const data: unknown = await res.json();
    const trace =
      typeof data === "object" && data !== null && "trace" in data
        ? data.trace
        : null;
    if (!isPreviewTrace(trace)) throw new Error("Aperçu du parcours invalide.");
    return trace;
  }

  /**
   * Publie ma sortie dans la bibliothèque sous ce nom, masquée avec la distance de ma carte,
   * qu'il suit ensuite, ou entière avec 0 (#213) ; renvoie l'identifiant du parcours.
   */
  async publishRoute(
    activityId: string,
    name: string,
    maskMeters: TrackMaskMeters,
  ): Promise<string> {
    const res = await this.authorizedFetch("/api/routes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activityId, name, maskMeters }),
    });
    const data: unknown = await res.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("id" in data) ||
      typeof data.id !== "string"
    )
      throw new Error("Réponse de publication invalide.");
    return data.id;
  }

  /** Retire de la bibliothèque un parcours que j'ai publié. */
  async removeLibraryRoute(id: string): Promise<void> {
    await this.authorizedFetch(`/api/routes/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  }
}
