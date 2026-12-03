export type RaidSport = 'run' | 'bike' | 'swim';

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

export interface RaidContribution {
  raidId: string;
  confirmedDamage: number;
  appliedDamage: number;
  raidAlreadyEnded: boolean;
}

export interface RaidBatchReceipt {
  recordingId: string;
  sequence: number;
  targetRaidId: string | null;
  contributions: RaidContribution[];
  expiredContribution?: boolean;
}

export interface LiveRaidSummary {
  id: string;
  name: string;
  maxHealth: number;
  currentHealth: number;
  status: 'active' | 'completed' | 'expired';
  expiresAt: Date | null;
  opensAt: Date;
  finishedAt: Date | null;
  zone: object | null;
  personalDamage: number;
  version: number;
  runWeight: number;
  bikeWeight: number;
  swimWeight: number;
  elevationWeight: number;
  imageUrl?: string | null;
}

export interface LiveRaidRepository {
  list(playerId: string, recent: boolean, zones: boolean, raidId?: string): Promise<LiveRaidSummary[]>;
  confirm(playerId: string, batch: RaidBatch): Promise<RaidBatchReceipt | null>;
}
