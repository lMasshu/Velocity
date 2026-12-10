import type { AuthSession } from "./auth";

/** Erreur HTTP renvoyée par l'API (le statut permet de distinguer rejet et panne). */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly teamProfileCooldown?: {
      field: "name" | "avatar";
      availableAt: string;
    },
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** L'activité a déjà été importée : l'API l'a refusée sans recréditer d'XP (HTTP 409). */
export class ActivityAlreadyImportedError extends ApiError {
  constructor(readonly activityId: string | undefined) {
    super("Activity already imported", 409);
    this.name = "ActivityAlreadyImportedError";
  }
}

/**
 * Diagnostic de l'API REST.
 */
export interface HealthCheckResponse {
  status: string;
  service: string;
  timestamp: string;
}

export class HttpClient {
  protected readonly baseUrl: string;
  protected authToken?: string;
  protected unauthorizedHandler?: () => void;
  protected sessionVersion = 0;

  constructor(baseUrl?: string) {
    this.baseUrl =
      baseUrl ||
      (typeof import.meta !== "undefined" &&
        import.meta.env?.VITE_API_BASE_URL) ||
      "http://localhost:3000";
  }

  /** Adresse complète d'un chemin renvoyé par l'API (ex. photo de profil). */
  resolveUrl(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  /** Définit (ou efface) le jeton envoyé avec chaque requête authentifiée. */
  setAuthToken(token?: string): void {
    this.authToken = token;
    this.sessionVersion += 1;
  }

  get authSessionVersion(): number {
    return this.sessionVersion;
  }

  /** Appelé quand l'API rejette la session (401) : expirée, révoquée ou compte supprimé. */
  onUnauthorized(handler?: () => void): void {
    this.unauthorizedHandler = handler;
  }

  /**
   * Vérifie la connectivité et la santé du serveur backend.
   */
  async checkHealth(): Promise<HealthCheckResponse> {
    const res = await fetch(`${this.baseUrl}/health`, {
      method: "GET",
    });
    if (!res.ok) {
      throw new Error(`API health check failed with status ${res.status}`);
    }
    return res.json();
  }

  protected async authRequest<T = AuthSession>(
    path: string,
    body: unknown,
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await this.toError(res);
    return res.json();
  }

  protected async authorizedFetch(
    path: string,
    init: RequestInit & { headers?: Record<string, string> },
  ): Promise<Response> {
    const headers: Record<string, string> = { ...init.headers };
    const token = this.authToken;
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    if (res.ok) return res;

    if (res.status === 401 && this.authToken === token)
      this.unauthorizedHandler?.();
    throw await this.toError(res);
  }

  protected async toError(res: Response): Promise<ApiError> {
    const body = (await res.json().catch(() => ({}))) as {
      error?: string;
      activityId?: string;
      code?: string;
      field?: unknown;
      availableAt?: unknown;
    } | null;
    if (res.status === 409 && typeof body?.activityId === "string") {
      return new ActivityAlreadyImportedError(body.activityId);
    }
    return new ApiError(
      (typeof body?.error === "string" && body.error) ||
        `Erreur du serveur (${res.status})`,
      res.status,
      typeof body?.code === "string" ? body.code : undefined,
      res.status === 409 &&
        body?.code === "TEAM_PROFILE_COOLDOWN" &&
        (body.field === "name" || body.field === "avatar") &&
        typeof body.availableAt === "string" &&
        Number.isFinite(Date.parse(body.availableAt))
        ? { field: body.field, availableAt: body.availableAt }
        : undefined,
    );
  }
}
