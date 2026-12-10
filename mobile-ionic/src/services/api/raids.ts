import type {
  LiveRaid,
  RaidBatch,
  RaidJobStatus,
  RaidReceipt,
} from "../../data/liveRaid";
import { RoutesApi } from "./routes";

export class RaidsApi extends RoutesApi {
  async listRaids(
    view: "active" | "recent" = "active",
    zones = true,
    region?: string,
  ): Promise<LiveRaid[]> {
    const response = await this.authorizedFetch(
      `/api/raids?view=${view}&zones=${Number(zones)}${region ? `&region=${encodeURIComponent(region)}` : ""}`,
      {},
    );
    return response.json();
  }

  async locateRaidRegion(
    longitude: number,
    latitude: number,
    signal: AbortSignal,
  ): Promise<string | null> {
    const response = await this.authorizedFetch("/api/raids/region", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ longitude, latitude }),
      signal,
    });
    const { regionCode } = (await response.json()) as {
      regionCode: string | null;
    };
    return regionCode;
  }

  async watchRaids(signal: AbortSignal, refresh: () => void): Promise<void> {
    const response = await this.authorizedFetch("/api/raids/events", {
      signal,
    });
    const reader = response.body
      ?.pipeThrough(new TextDecoderStream())
      .getReader();
    if (!reader) return;
    let pending = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        pending += value;
        const messages = pending.split("\n\n");
        pending = messages.pop() ?? "";
        if (messages.some((message) => message === "data: raids")) refresh();
      }
    } finally {
      reader.releaseLock();
    }
  }

  async confirmRaidBatch(batch: RaidBatch): Promise<RaidReceipt> {
    const response = await this.authorizedFetch("/api/raids/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    return response.json();
  }

  async enqueueRaidBatch(batch: RaidBatch): Promise<RaidJobStatus> {
    const response = await this.authorizedFetch("/api/raids/batches/async", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(batch),
    });
    return response.json();
  }

  async getRaidBatch(batchId: string): Promise<RaidJobStatus> {
    const response = await this.authorizedFetch(
      `/api/raids/batches/${batchId}`,
      {},
    );
    return response.json();
  }
}
