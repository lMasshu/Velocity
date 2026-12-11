import type { PracticedSport } from "../practicedSports";
import {
  isTrackMaskMeters,
  type TrackPrivacySettings,
  type TrackVisibility,
} from "../trackPrivacy";
import { StravaApi } from "./strava";

/**
 * Profil du joueur connecté (renvoyé uniquement à son propriétaire).
 */
export interface PlayerProfileDto {
  teamName?: string;
  id: string;
  username: string;
  email: string;
  level: number;
  experience: number;
  coachEnabled?: boolean;
  createdAt: string;
  /** Le compte a un mot de passe (sinon : créé via Google). */
  hasPassword: boolean;
  /** Un compte Google est rattaché. */
  googleLinked: boolean;
  /** Chemin de la photo de profil (à passer à `apiClient.resolveUrl`), `null` sans photo. */
  avatarUrl?: string | null;
  /** Sport pratiqué affiché sur le profil, `null` s'il n'est pas renseigné. */
  practicedSport?: PracticedSport | null;
  /** Compte public ou privé (public pour un compte créé avant ce réglage). */
  accountVisibility?: AccountVisibility;
  /** Cadre d'avatar équipé (#168) ; `null` ou absent : aucun. */
  equippedFrame?: string | null;
  /** Carte de mes sorties (#120) : à moi seul ou aussi à mes abonnés ; cachée si absent. */
  trackVisibility?: TrackVisibility;
  /** Rayon (m) masqué pour mes abonnés autour du départ et de l'arrivée ; 200 si absent. */
  trackMaskMeters?: number;
  /** « Vu » des conversations (#222), réciproque ; actif si absent. */
  readReceipts?: boolean;
}

/** Privé : hors amis, les autres joueurs ne voient que l'en-tête du profil. */
export type AccountVisibility = "public" | "private";

export interface PublicPlayerDto {
  id: string;
  username: string;
  level: number;
  experience: number;
  createdAt: string;
  /** Chemin de la photo de profil, `null` (ou absent) sans photo. */
  avatarUrl?: string | null;
  /** Sport pratiqué, visible de tous ; `null` (ou absent) s'il n'est pas renseigné. */
  practicedSport?: PracticedSport | null;
  accountVisibility?: AccountVisibility;
  /** Cadre d'avatar équipé (#168), dessiné par `PlayerAvatar` ; `null` ou absent : aucun. */
  equippedFrame?: string | null;
}

/** Joueur trouvé par la recherche : on sait si on le suit déjà. */
export interface SearchedPlayerDto extends PublicPlayerDto {
  following: boolean;
}

export type MessagePeerDto = Pick<
  PublicPlayerDto,
  "id" | "username" | "avatarUrl" | "equippedFrame"
>;

export class PlayersApi extends StravaApi {
  /** Remplace ma photo de profil (data URL JPEG/PNG/WebP) ; renvoie son nouveau chemin. */
  async uploadAvatar(dataUrl: string): Promise<string> {
    const res = await this.authorizedFetch("/api/players/me/avatar", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: dataUrl }),
    });
    const data = (await res.json()) as { avatarUrl: string };
    return data.avatarUrl;
  }

  /** Retire ma photo de profil (retour à l'initiale du pseudo). */
  async deleteAvatar(): Promise<void> {
    await this.authorizedFetch("/api/players/me/avatar", { method: "DELETE" });
  }

  /**
   * Récupère le profil du joueur connecté.
   */
  async getCurrentPlayer(): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me", {
      method: "GET",
    });
    return res.json();
  }

  /** Rend le compte public ou privé. */
  async updateAccountVisibility(
    accountVisibility: AccountVisibility,
  ): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me/visibility", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountVisibility }),
    });
    return res.json();
  }

  /**
   * Montre ou cache la carte de mes sorties à mes abonnés et règle la distance masquée
   * autour du départ et de l'arrivée (#120), pour toutes mes sorties. Renvoie le réglage
   * enregistré par l'API.
   */
  async updateTrackPrivacy(
    settings: TrackPrivacySettings,
  ): Promise<TrackPrivacySettings> {
    const response = await this.authorizedFetch(
      "/api/players/me/track-privacy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visibility: settings.visibility,
          maskMeters: settings.maskMeters,
        }),
      },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("trackVisibility" in data) ||
      (data.trackVisibility !== "owner" &&
        data.trackVisibility !== "followers") ||
      !("trackMaskMeters" in data) ||
      !isTrackMaskMeters(data.trackMaskMeters)
    ) {
      throw new Error("Réglage de la carte invalide.");
    }
    return {
      visibility: data.trackVisibility,
      maskMeters: data.trackMaskMeters,
    };
  }

  /**
   * Montre ou coupe le « Vu » des conversations (#222). Réciproque : coupé, je ne vois plus
   * non plus celui de mes amis. Renvoie le réglage enregistré par l'API.
   */
  async updateReadReceipts(readReceipts: boolean): Promise<boolean> {
    const response = await this.authorizedFetch(
      "/api/players/me/read-receipts",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ readReceipts }),
      },
    );
    const data: unknown = await response.json();
    if (
      typeof data !== "object" ||
      data === null ||
      !("readReceipts" in data) ||
      typeof data.readReceipts !== "boolean"
    ) {
      throw new Error("Réglage « Vu » invalide.");
    }
    return data.readReceipts;
  }

  /** Change le sport pratiqué affiché sur le profil (`null` l'efface). */
  async updatePracticedSport(
    practicedSport: PracticedSport | null,
  ): Promise<PlayerProfileDto> {
    const res = await this.authorizedFetch("/api/players/me/practiced-sport", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ practicedSport }),
    });
    return res.json();
  }

  /**
   * Joueurs inscrits (sauf moi) dont le pseudo contient `query` ; tous si vide.
   * L'API en renvoie 20 par défaut, 50 au plus.
   */
  async searchPlayers(
    query = "",
    limit?: number,
  ): Promise<SearchedPlayerDto[]> {
    const params = new URLSearchParams({ q: query.trim() });
    if (limit !== undefined) params.set("limit", String(limit));
    const res = await this.authorizedFetch(`/api/players?${params}`, {
      method: "GET",
    });
    const data = (await res.json()) as { players?: SearchedPlayerDto[] };
    return data.players || [];
  }
}
