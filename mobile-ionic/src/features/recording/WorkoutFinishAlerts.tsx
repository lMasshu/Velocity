import { IonAlert } from "@ionic/react";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { formatProgressPoints } from "../../services/progressPoints";
import { paceToSpeedKmh } from "../../services/workoutSport";
import { formatDuration } from "./liveWorkoutFormat";
import type { ActiveWorkoutMetrics } from "./useActiveWorkout";

/**
 * Fenêtres de fin de sortie : « Terminer la sortie ? » (annuler, supprimer ou
 * enregistrer), puis la confirmation de suppression. Les décisions restent à la
 * page : ce composant n'affiche que les fenêtres et transmet les choix.
 */
export default function WorkoutFinishAlerts({
  finishOpen,
  deleteOpen,
  metrics,
  estimatedXp,
  speedDisplay,
  onFinishDismiss,
  onDeleteDismiss,
  onCancel,
  onAskDelete,
  onSave,
  onKeep,
  onDelete,
}: {
  finishOpen: boolean;
  deleteOpen: boolean;
  metrics: ActiveWorkoutMetrics;
  estimatedXp: number;
  speedDisplay: boolean;
  onFinishDismiss: () => void;
  onDeleteDismiss: () => void;
  /** « Annuler » : la sortie n'est jamais perdue. */
  onCancel: () => void;
  /** « Supprimer la sortie » : ouvre la confirmation. */
  onAskDelete: () => void;
  onSave: () => void;
  /** « Garder » dans la confirmation : retour à la fenêtre de fin. */
  onKeep: () => void;
  /** Suppression confirmée. */
  onDelete: () => void;
}): React.JSX.Element {
  // Les gestionnaires ne renvoient rien : un `false` empêcherait IonAlert de se fermer.
  return (
    <>
      <IonAlert
        isOpen={finishOpen}
        backdropDismiss={false}
        onDidDismiss={onFinishDismiss}
        header="Terminer la sortie ?"
        subHeader={`${formatMetricNumber(metrics.distanceKm, { maximumFractionDigits: 2 })} km parcourus • ≈ ${formatProgressPoints(estimatedXp, { signed: true })}`}
        message={`Temps total : ${formatDuration(metrics.elapsedSeconds)} • ${
          speedDisplay
            ? `Vitesse : ${paceToSpeedKmh(metrics.paceMinPerKm)} km/h`
            : `Allure : ${metrics.paceMinPerKm} min/km`
        } • Dénivelé : +${metrics.elevationGainMeters} m.`}
        buttons={[
          {
            // Revenir en arrière ne fait jamais perdre la sortie : elle reprend.
            text: "Annuler",
            role: "cancel",
            handler: () => {
              onCancel();
            },
          },
          {
            text: "Supprimer la sortie",
            role: "destructive",
            handler: () => {
              onAskDelete();
            },
          },
          {
            text: "Enregistrer l'activité",
            handler: () => {
              onSave();
            },
          },
        ]}
      />

      <IonAlert
        isOpen={deleteOpen}
        backdropDismiss={false}
        onDidDismiss={onDeleteDismiss}
        header="Supprimer cette sortie ?"
        message="Elle ne sera pas enregistrée. Cette action est définitive."
        buttons={[
          {
            text: "Garder",
            role: "cancel",
            handler: () => {
              onKeep();
            },
          },
          {
            text: "Supprimer",
            role: "destructive",
            handler: () => {
              onDelete();
            },
          },
        ]}
      />
    </>
  );
}
