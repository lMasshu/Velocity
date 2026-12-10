import type { ActivityRecording } from "../../data/activityRecording";
import { isActivityDetail, isPrivacyRadius } from "../activityDetail";
import type { PrivacyRadiusMeters } from "../activitySeries";
import type { SportType } from "../activityStats";
import { CoachApi } from "./coach";

/** Séance importée depuis le magasin santé du téléphone (sert au dédoublonnage côté API). */
export interface ExternalActivityRef {
  source: "health-connect" | "apple-health";
  id: string;
  /** Montre d'origine si connue (ex. « Garmin Forerunner 255 »). */
  deviceName?: string;
}

/**
 * Données d'une course à soumettre pour enregistrement.
 */
export interface SaveActivityDto {
  clientActivityId?: string;
  /** Type d'activité physique */
  activityType: SportType;
  /** Horodatage ISO de début */
  startedAt: string;
  /** Horodatage ISO de fin */
  endedAt: string;
  /** Durée active de l'entraînement en secondes */
  durationSeconds: number;
  /** Distance cumulée en mètres */
  distanceMeters: number;
  /** Dénivelé positif cumulé en mètres */
  elevationGainMeters?: number;
  /** Liste ordonnée des coordonnées géographiques GPS du tracé */
  coordinates?: [longitude: number, latitude: number][];
  recording?: ActivityRecording;
  /** Renseigné pour une séance importée depuis une montre. */
  external?: ExternalActivityRef;
}

/**
 * Résultat retourné par l'API lors de l'enregistrement réussi d'une sortie.
 */
export interface ActivitySaveResult {
  /** Identifiant unique de l'activité enregistrée */
  activityId: string;
  /** Points d'XP attribués pour cette sortie */
  xpEarned: number;
  /** Nouveau niveau du joueur */
  newLevel: number;
  /** Niveau précédent du joueur */
  previousLevel: number;
  /** Vrai si la course a déclenché une montée de niveau */
  levelUp: boolean;
  /** Expérience totale cumulée */
  totalExperience: number;
  /** Distance enregistrée */
  distanceMeters: number;
  /** Durée enregistrée */
  durationSeconds: number;
}

/**
 * Données d'une activité retournée par l'API REST.
 */
export interface ActivityDto {
  pendingSync?: boolean;
  syncRejection?: string;
  id: string;
  playerId: string;
  activityType: SportType;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  distanceMeters: number;
  elevationGainMeters: number;
  coordinates: [longitude: number, latitude: number][];
  recording?: ActivityRecording;
  external?: ExternalActivityRef;
  /** XP créditée par le serveur ; absente tant que la sortie n'est pas envoyée. */
  xpEarned?: number;
  /**
   * Rayon (m) à masquer pour les amis autour du départ et de l'arrivée, enregistré mais
   * pas encore appliqué (#120) ; absent tant que la sortie attend l'envoi.
   */
  privacyRadiusMeters?: number;
  createdAt: string;
}

/** Activité sans tracé ni enregistrement brut, pour les statistiques par période. */
export type ActivitySummaryDto = Omit<ActivityDto, "coordinates" | "recording">;

export class ActivitiesApi extends CoachApi {
  async downloadActivityGpx(activityId: string): Promise<Blob> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/gpx`,
      {},
    );
    return response.blob();
  }

  /**
   * Enregistre une activité terminée pour le joueur connecté.
   */
  async saveActivity(data: SaveActivityDto): Promise<ActivitySaveResult> {
    const res = await this.authorizedFetch("/api/activities", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    return res.json();
  }

  /**
   * Récupère la liste des activités récentes du joueur connecté.
   */
  async getPlayerActivities(): Promise<ActivityDto[]> {
    const res = await this.authorizedFetch("/api/activities/me", {
      method: "GET",
    });
    const data = (await res.json()) as { activities?: ActivityDto[] };
    return data.activities || [];
  }

  async getActivity(id: string, signal: AbortSignal) {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(id)}`,
      { method: "GET", signal },
    );
    const data: unknown = await response.json();
    if (!isActivityDetail(data) || data.id !== id)
      throw new Error("Données de sortie invalides.");
    return data;
  }

  /**
   * Enregistre le rayon à masquer pour mes amis autour du départ et de l'arrivée d'une de
   * mes sorties, en vue de leur carte (#120). Renvoie le rayon enregistré par l'API.
   */
  async updateActivityPrivacy(
    activityId: string,
    privacyRadiusMeters: PrivacyRadiusMeters,
  ): Promise<{ privacyRadiusMeters: number }> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/privacy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ privacyRadiusMeters }),
      },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("privacyRadiusMeters" in data) ||
      !isPrivacyRadius(data.privacyRadiusMeters)
    ) {
      throw new Error("Réglage de masquage invalide.");
    }
    return { privacyRadiusMeters: data.privacyRadiusMeters };
  }

  /**
   * Résumés des activités du joueur connecté commencées dans [from, to[.
   * Les bornes sont calculées par l'appli, dans le fuseau horaire du téléphone.
   */
  async getActivitySummaries(
    from: Date,
    to: Date,
  ): Promise<ActivitySummaryDto[]> {
    const query = new URLSearchParams({
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const res = await this.authorizedFetch(
      `/api/activities/me/summary?${query.toString()}`,
      { method: "GET" },
    );
    const data = (await res.json()) as { activities?: ActivitySummaryDto[] };
    return data.activities || [];
  }
}
