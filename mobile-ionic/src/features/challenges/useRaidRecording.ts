import { useEffect, useRef, useState } from "react";
import type {
  LiveRaid,
  RaidReceipt,
  RaidSample,
  RaidSport,
} from "../../data/liveRaid";
import { useRaidFeed } from "../../hooks/useRaidFeed";
import { useToasts } from "../../hooks/useToasts";
import type { SportType } from "../../services/activityStats";
import { apiClient } from "../../services/apiClient";
import { estimateRaidDamage } from "../../services/raidEstimate";
import {
  appendRaidSamples,
  RAID_PENDING,
  RAID_RECEIPT,
  syncRaidOutbox,
} from "../../services/workoutOutbox";
import type { RecordingSnapshot } from "../recording/workoutRecording";
import type { WorkoutStatus } from "../recording/useActiveWorkout";

/**
 * Les raids ne connaissent que course, vélo et natation : le trail et le ski de fond
 * comptent comme une course, le VTT comme du vélo ; les autres sports n'y participent pas.
 */
export function raidSportFor(sport: SportType): RaidSport | null {
  return sport === "trail" || sport === "cross-country-ski"
    ? "run"
    : sport === "mtb"
      ? "bike"
      : sport === "run" || sport === "bike" || sport === "swim"
        ? sport
        : null;
}

export interface RaidRecordingOptions {
  playerId: string | undefined;
  /** Sport enregistré (celui de la quête si elle en impose un). */
  sport: SportType;
  /** Onglet Enregistrer visible : le fil des défis collectifs n'est lu que dans ce cas. */
  pageActive: boolean;
  recordingSessionId: number;
  recordingSnapshot: RecordingSnapshot | null;
  status: WorkoutStatus;
}

export interface RaidRecordingState {
  /** Défis collectifs actifs (fil de la carte). */
  liveRaids: LiveRaid[] | undefined;
  /** Sport de raid de la sortie, ou null s'il ne compte pas pour les défis collectifs. */
  raidSport: RaidSport | null;
  /** Défi collectif visé par la dernière contribution confirmée. */
  raidTarget: string | null;
  /** Contribution envoyée, en attente de validation par le serveur. */
  raidPending: boolean;
  /** Contribution estimée hors ligne, en points. */
  raidEstimate: number;
  offline: boolean;
}

/**
 * Copie les points GPS de la sortie en cours dans la file des défis collectifs
 * (IndexedDB, par compte), l'envoie une fois la sortie terminée et suit les
 * reçus du serveur. Hors ligne, estime la contribution à partir du fil des défis.
 */
export function useRaidRecording({
  playerId,
  sport,
  pageActive,
  recordingSessionId,
  recordingSnapshot,
  status,
}: RaidRecordingOptions): RaidRecordingState {
  const { showToast } = useToasts();
  const [raidTarget, setRaidTarget] = useState<string | null>(null);
  const [raidPending, setRaidPending] = useState(false);
  const liveRaids = useRaidFeed(playerId, false, pageActive).feed?.active;
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [raidEstimate, setRaidEstimate] = useState(0);
  const [raidWriteTick, setRaidWriteTick] = useState(0);
  const raidRecording = useRef<{
    playerId: string;
    session: number;
    id: string;
    copied: number;
    writing?: boolean;
    last?: RaidSample;
  }>(null);
  const raidSport = raidSportFor(sport);
  const samples = recordingSnapshot?.recording.samples;
  const segments = recordingSnapshot?.recording.segments;
  useEffect(() => {
    const networkChanged = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", networkChanged);
    window.addEventListener("offline", networkChanged);
    return () => {
      window.removeEventListener("online", networkChanged);
      window.removeEventListener("offline", networkChanged);
    };
  }, []);
  useEffect(() => {
    if (!playerId || !raidSport || !samples?.length || !segments) return;
    const version = apiClient.authSessionVersion;
    const isCurrent = () => version === apiClient.authSessionVersion;
    if (
      raidRecording.current?.session !== recordingSessionId ||
      raidRecording.current.playerId !== playerId
    ) {
      raidRecording.current = {
        playerId,
        session: recordingSessionId,
        id: crypto.randomUUID(),
        copied: 0,
      };
      setRaidEstimate(0);
      setRaidTarget(null);
      setRaidPending(false);
    }
    const recording = raidRecording.current;
    if (recording.writing || recording.copied >= samples.length) return;
    const fresh = segments.flatMap((segment, period) =>
      segment.sampleIndices.flatMap((index) => {
        const sample = samples[index];
        return index >= recording.copied &&
          sample.source === "gps" &&
          sample.horizontalAccuracyMeters !== null
          ? [
              {
                latitude: sample.latitude,
                longitude: sample.longitude,
                recordedAt: new Date(sample.timestampMs).toISOString(),
                accuracyM: sample.horizontalAccuracyMeters,
                altitudeM: sample.altitudeMeters ?? undefined,
                period,
              },
            ]
          : [];
      }),
    );
    recording.writing = true;
    const persist = fresh.length
      ? appendRaidSamples(playerId, recording.id, raidSport, fresh)
      : Promise.resolve();
    void persist
      .then(() => {
        recording.copied = samples.length;
        recording.writing = false;
        if (!isCurrent() || raidRecording.current !== recording) return;
        let estimate = 0;
        for (const sample of fresh) {
          if (offline && liveRaids && recording.last)
            estimate += estimateRaidDamage(recording.last, sample, liveRaids);
          recording.last = sample;
        }
        if (estimate) setRaidEstimate((value) => value + estimate);
        setRaidWriteTick((value) => value + 1);
        if (status === "finished")
          void syncRaidOutbox(playerId, isCurrent).catch(() => undefined);
      })
      .catch(() => {
        recording.writing = false;
        showToast({
          message:
            "La contribution au défi collectif n’a pas pu être enregistrée.",
          tone: "error",
        });
        window.setTimeout(() => {
          if (isCurrent() && raidRecording.current === recording)
            setRaidWriteTick((value) => value + 1);
        }, 5000);
      });
  }, [
    playerId,
    samples,
    segments,
    recordingSessionId,
    raidSport,
    status,
    showToast,
    offline,
    liveRaids,
    raidWriteTick,
  ]);
  useEffect(() => {
    const onReceipt = (event: Event) => {
      const receipt = (
        event as CustomEvent<RaidReceipt & { recordingId: string }>
      ).detail;
      if (receipt.recordingId === raidRecording.current?.id) {
        setRaidPending(false);
        setRaidTarget(receipt.targetRaidId);
        setRaidEstimate(0);
      }
    };
    const onPending = (event: Event) => {
      if (
        (event as CustomEvent<{ recordingId: string }>).detail.recordingId ===
        raidRecording.current?.id
      ) {
        setRaidPending(true);
      }
    };
    window.addEventListener(RAID_RECEIPT, onReceipt);
    window.addEventListener(RAID_PENDING, onPending);
    return () => {
      window.removeEventListener(RAID_RECEIPT, onReceipt);
      window.removeEventListener(RAID_PENDING, onPending);
    };
  }, []);

  return {
    liveRaids,
    raidSport,
    raidTarget,
    raidPending,
    raidEstimate,
    offline,
  };
}
