import { PrivacyApi } from "./privacy";

export interface StravaConnection {
  available: boolean;
  athleteId: string | null;
}

export interface StravaExportStatus {
  state:
    | "not-linked"
    | "ready"
    | "queued"
    | "sending"
    | "processing"
    | "published"
    | "failed"
    | "unknown";
  activityId?: string;
}

export class StravaApi extends PrivacyApi {
  async getStravaConnection(signal?: AbortSignal): Promise<StravaConnection> {
    const response = await this.authorizedFetch("/api/strava/connection", {
      signal,
    });
    return response.json();
  }

  async authorizeStrava(): Promise<string> {
    const response = await this.authorizedFetch("/api/strava/authorize", {
      method: "POST",
    });
    const data: { url: string } = await response.json();
    return data.url;
  }

  async disconnectStrava(): Promise<void> {
    await this.authorizedFetch("/api/strava/connection", { method: "DELETE" });
  }

  async getStravaExport(
    activityId: string,
    signal?: AbortSignal,
  ): Promise<StravaExportStatus> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/strava-export`,
      { signal },
    );
    return response.json();
  }

  async sendActivityToStrava(activityId: string): Promise<StravaExportStatus> {
    const response = await this.authorizedFetch(
      `/api/activities/${encodeURIComponent(activityId)}/strava-export`,
      { method: "POST" },
    );
    return response.json();
  }
}
