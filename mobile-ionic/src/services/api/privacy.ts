import type { PrivacyKind, PrivacyRequest } from "../privacyRequests";
import { AuthApi } from "./auth";

/** Délais des demandes RGPD : un réseau mobile bloqué ne doit pas laisser la page en chargement. */
const PRIVACY_READ_TIMEOUT_MS = 10_000;
const PRIVACY_WRITE_TIMEOUT_MS = 15_000;
const PRIVACY_EXPORT_TIMEOUT_MS = 30_000;

function withDeadline(
  signal: AbortSignal | undefined,
  ms: number,
): AbortSignal {
  const deadline = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

export class PrivacyApi extends AuthApi {
  async getPrivacyConfiguration(signal?: AbortSignal): Promise<{
    enabled: boolean;
    contact: string | null;
    pilot: boolean;
    webOrigin: string | null;
  }> {
    const response = await fetch(
      this.resolveUrl("/api/privacy/configuration"),
      { signal: withDeadline(signal, PRIVACY_READ_TIMEOUT_MS) },
    );
    if (!response.ok) throw new Error("Impossible de charger ce service.");
    return response.json();
  }

  async getPrivacyRequests(signal?: AbortSignal): Promise<PrivacyRequest[]> {
    const response = await this.authorizedFetch("/api/privacy/requests", {
      signal: withDeadline(signal, PRIVACY_READ_TIMEOUT_MS),
    });
    return response.json();
  }

  async submitPrivacyRequest(
    kind: PrivacyKind,
    detail: string,
  ): Promise<{ status: "created" | "confirmation_pending" }> {
    const response = await this.authorizedFetch("/api/privacy/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, detail }),
      signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
    });
    return response.json();
  }

  async confirmPrivacyErasure(token: string): Promise<void> {
    await this.authorizedFetch("/api/privacy/requests/confirmation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
    });
  }

  async addPrivacySupplement(id: string, message: string): Promise<void> {
    await this.authorizedFetch(
      `/api/privacy/requests/${encodeURIComponent(id)}/supplement`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
        signal: AbortSignal.timeout(PRIVACY_WRITE_TIMEOUT_MS),
      },
    );
  }

  async downloadPrivacyExport(id: string): Promise<Blob> {
    const response = await this.authorizedFetch(
      `/api/privacy/requests/${encodeURIComponent(id)}/export`,
      { signal: AbortSignal.timeout(PRIVACY_EXPORT_TIMEOUT_MS) },
    );
    return response.blob();
  }
}
