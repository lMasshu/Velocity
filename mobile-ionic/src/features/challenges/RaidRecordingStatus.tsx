import {
  collectiveChallengeStatus,
  estimatedContributionStatus,
} from "../../services/collectiveChallenge";
import type { WorkoutStatus } from "../recording/useActiveWorkout";
import type { RaidRecordingState } from "./useRaidRecording";

/**
 * Statut du défi collectif pendant la sortie, sous les onglets de l'écran
 * Enregistrer : progression du défi visé, contribution estimée hors ligne ou
 * contribution en attente de validation. Rien hors enregistrement.
 */
export default function RaidRecordingStatus({
  status,
  raid,
}: {
  status: WorkoutStatus;
  raid: RaidRecordingState;
}): React.JSX.Element | null {
  if (status !== "recording") return null;
  const { liveRaids, raidTarget, raidSport, offline, raidEstimate } = raid;
  return (
    <>
      {liveRaids
        ?.filter((live) => live.id === raidTarget)
        .map((live) => (
          <div
            key={live.id}
            role="status"
            className="map-workout-challenge-status"
          >
            {collectiveChallengeStatus(live)}
          </div>
        ))}
      {raidSport && offline && (
        <div role="status" className="map-workout-challenge-status">
          {liveRaids?.length
            ? estimatedContributionStatus(raidEstimate)
            : "Vérification à la reconnexion"}
        </div>
      )}
      {!offline && raid.raidPending && (
        <div role="status" className="map-workout-challenge-status">
          Contribution en attente de validation
        </div>
      )}
    </>
  );
}
