export type RaidSport = "run" | "bike" | "swim";

export interface RaidSample {
  recordedAt: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  altitudeM?: number;
  period: number;
}

export interface RaidBatch {
  recordingId: string;
  sport: RaidSport;
  sequence: number;
  samples: RaidSample[];
}

export interface RaidReceipt {
  recordingId: string;
  expiredContribution?: boolean;
  targetRaidId: string | null;
  contributions: {
    raidId: string;
    confirmedDamage: number;
    appliedDamage: number;
    raidAlreadyEnded: boolean;
  }[];
}

export type RaidJobStatus =
  | { batchId: string; status: "pending" }
  | { batchId: string; status: "confirmed"; receipt: RaidReceipt }
  | { batchId: string; status: "rejected"; reason: string };

export interface LiveRaid {
  id: string;
  name: string;
  maxHealth: number;
  currentHealth: number;
  personalDamage: number;
  version?: number;
  status: "active" | "completed" | "expired" | "settling";
  scope?: "national" | "regional" | null;
  regionCode?: string | null;
  regionName?: string;
  description?: string;
  imageUrl?: string | null;
  expiresAt: string | null;
  runWeight?: number;
  bikeWeight?: number;
  swimWeight?: number;
  elevationWeight?: number;
  zone: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
}
