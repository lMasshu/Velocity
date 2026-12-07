import { MAX_SPEED_KMH, type ActivityType } from '../entities/activity.js';
import type {
  RejectionBurstSignal,
  SuspectActivitySignal,
  SuspectCandidates,
  SuspectPlayerSignal,
} from '../ports/adminRepository.js';

export type { RejectionBurstSignal };

/** Fraction de MAX_SPEED_KMH à partir de laquelle une sortie validée entre en zone grise. */
export const SUSPECT_SPEED_RATIO = 0.7;
export const GREY_ZONE_MIN_DURATION_SECONDS = 300;
export const GREY_ZONE_MIN_DISTANCE_METERS = 1000;
export const REJECTIONS_7D_MEDIUM_THRESHOLD = 3;
export const REJECTIONS_7D_HIGH_THRESHOLD = 6;
export const XP_24H_SPIKE_THRESHOLD = 4000;
export const BLOCKS_ALERT_THRESHOLD = 3;

export function greyZoneThresholdKmh(activityType: ActivityType): number {
  return Math.round(MAX_SPEED_KMH[activityType] * SUSPECT_SPEED_RATIO * 10) / 10;
}

export function buildSuspectSignals(input: SuspectCandidates): SuspectPlayerSignal[] {
  const map = new Map<string, SuspectPlayerSignal>();

  const ensure = (p: {
    playerId: string;
    username: string;
    level?: number;
    accountStatus?: string;
  }) => {
    let entry = map.get(p.playerId);
    if (!entry) {
      entry = {
        playerId: p.playerId,
        username: p.username,
        level: p.level ?? 1,
        accountStatus: p.accountStatus ?? 'active',
        flags: [],
        severity: 'medium',
        xpLast24h: 0,
        rejectionsLast7d: 0,
        cheatingReports: 0,
        blocksReceived: 0,
        suspiciousActivities: [],
      };
      map.set(p.playerId, entry);
    } else {
      if (p.level !== undefined) entry.level = p.level;
      if (p.accountStatus !== undefined) entry.accountStatus = p.accountStatus;
    }
    return entry;
  };

  // 1. Sorties enregistrées en zone grise (>= 70 % de MAX_SPEED_KMH sur >= 5 min et >= 1 km) ou hors plafond historique
  for (const act of input.speedAnomalies) {
    const sport = act.activityType as ActivityType;
    const hardLimit = MAX_SPEED_KMH[sport];
    if (!hardLimit) continue;
    const greyThreshold = greyZoneThresholdKmh(sport);
    const exceededHardLimit = act.speedKmh > hardLimit;
    if (!exceededHardLimit) {
      if (
        act.durationSeconds < GREY_ZONE_MIN_DURATION_SECONDS ||
        act.distanceMeters < GREY_ZONE_MIN_DISTANCE_METERS ||
        act.speedKmh < greyThreshold
      ) {
        continue;
      }
    }

    const entry = ensure({
      playerId: act.playerId,
      username: act.username,
      level: act.level,
      accountStatus: act.accountStatus,
    });
    entry.suspiciousActivities.push(act);

    const label = exceededHardLimit
      ? `Hors plafond AntiCheat (${act.activityType} : ${act.speedKmh.toFixed(1)} km/h / max ${hardLimit} km/h)`
      : `Zone grise vitesse (${act.activityType} : ${act.speedKmh.toFixed(1)} km/h, seuil ${greyThreshold} km/h)`;

    if (!entry.flags.includes(label)) entry.flags.push(label);
    if (exceededHardLimit || entry.suspiciousActivities.length >= 2) {
      entry.severity = 'high';
    }
  }

  // 2. Rejets répétés par AntiCheatService sur 7 jours
  for (const rej of input.rejectionBursts) {
    if (rej.rejectionsLast7d < REJECTIONS_7D_MEDIUM_THRESHOLD) continue;
    const entry = ensure(rej);
    entry.rejectionsLast7d = rej.rejectionsLast7d;
    entry.flags.push(`${rej.rejectionsLast7d} rejets AntiCheat (7j) — dernier : ${rej.lastReason}`);
    if (rej.rejectionsLast7d >= REJECTIONS_7D_HIGH_THRESHOLD) {
      entry.severity = 'high';
    }
  }

  // 3. Pics de points de progression sur 24h
  for (const spike of input.xpSpikes) {
    if (spike.xpLast24h < XP_24H_SPIKE_THRESHOLD) continue;
    const entry = ensure(spike);
    entry.xpLast24h = spike.xpLast24h;
    entry.flags.push(`Pic de points 24h (${spike.xpLast24h} points)`);
    if (spike.xpLast24h >= XP_24H_SPIKE_THRESHOLD * 2) entry.severity = 'high';
  }

  // 4. Signalements triche et blocages communautaires
  for (const acc of input.flaggedAccounts) {
    if (acc.cheatingReports === 0 && acc.blocksReceived < BLOCKS_ALERT_THRESHOLD) continue;
    const entry = ensure(acc);
    entry.cheatingReports = acc.cheatingReports;
    entry.blocksReceived = acc.blocksReceived;
    if (acc.cheatingReports > 0) {
      entry.flags.push(`${acc.cheatingReports} signalement(s) triche`);
      if (acc.cheatingReports >= 2) entry.severity = 'high';
    }
    if (acc.blocksReceived >= BLOCKS_ALERT_THRESHOLD) {
      entry.flags.push(`${acc.blocksReceived} blocages reçus`);
    }
  }

  return [...map.values()].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return b.flags.length - a.flags.length;
  });
}

export type SuspectActivityThresholds = {
  speedRatio: number;
  minDurationSeconds: number;
  minDistanceMeters: number;
  rejections7dMedium: number;
  rejections7dHigh: number;
  xp24hSpike: number;
  blocksAlert: number;
};

export function suspectThresholdsSummary(): SuspectActivityThresholds {
  return {
    speedRatio: SUSPECT_SPEED_RATIO,
    minDurationSeconds: GREY_ZONE_MIN_DURATION_SECONDS,
    minDistanceMeters: GREY_ZONE_MIN_DISTANCE_METERS,
    rejections7dMedium: REJECTIONS_7D_MEDIUM_THRESHOLD,
    rejections7dHigh: REJECTIONS_7D_HIGH_THRESHOLD,
    xp24hSpike: XP_24H_SPIKE_THRESHOLD,
    blocksAlert: BLOCKS_ALERT_THRESHOLD,
  };
}
