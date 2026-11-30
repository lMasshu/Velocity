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
}
