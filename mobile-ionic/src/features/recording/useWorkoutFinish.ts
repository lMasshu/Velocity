import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useToasts } from "../../hooks/useToasts";
import type { SportType } from "../../services/activityStats";
import { createActivityPayload } from "../../services/activityPayload";
import { apiClient } from "../../services/apiClient";
import { formatProgressPoints } from "../../services/progressPoints";
import { enqueueActivity } from "../../services/workoutOutbox";
import type { ActiveWorkoutController } from "./useActiveWorkout";
import type { RecordingSnapshot } from "./workoutRecording";

export interface WorkoutFinishOptions {
  workout: ActiveWorkoutController;
  /** Sport enregistré (celui de la quête si elle en impose un). */
  sport: SportType;
  playerId: string | undefined;
  /**
   * Sortie enregistrée : la page part vers le profil et ne doit pas renvoyer au
   * choix du sport pendant la navigation. Appelé juste avant cette navigation.
   */
  onLeaving: () => void;
  /** Sortie enregistrée ou supprimée : la page revient à son état de départ (vue, parcours). */
  onCleared: () => void;
}

/**
 * Fin d'une sortie : « Terminer » la met en pause et ouvre la fenêtre de fin, qui
 * l'enregistre (file hors ligne du compte, sinon envoi direct), la supprime après
 * confirmation ou la reprend. Renvoie l'ouverture de la fenêtre et les propriétés
 * de `WorkoutFinishAlerts`.
 */
export function useWorkoutFinish({
  workout,
  sport,
  playerId,
  onLeaving,
  onCleared,
}: WorkoutFinishOptions) {
  const navigate = useNavigate();
  const { showToast } = useToasts();
  const latestWorkoutRef = useRef(workout);
  latestWorkoutRef.current = workout;
  const savingRef = useRef(false);
  const [workoutFinishedModal, setWorkoutFinishedModal] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  /** « Annuler » dans la fenêtre de fin reprend la course si elle tournait avant « Terminer ». */
  const resumeOnCancelRef = useRef(false);
  /** Heure du clic sur « Terminer » : c'est la fin réelle de la sortie, même si on enregistre après. */
  const finishRequestedAtRef = useRef<number | null>(null);

  const handleSaveWorkout = useCallback(
    async (snapshot: RecordingSnapshot | null) => {
      if (savingRef.current || !snapshot) return;
      const savedSessionId =
        latestWorkoutRef.current.metrics.recordingSessionId;
      savingRef.current = true;
      try {
        const payload = createActivityPayload(snapshot, sport);
        if (playerId) {
          await enqueueActivity(playerId, crypto.randomUUID(), payload);
          showToast({
            message: "Sortie enregistrée.",
            tone: "success",
          });
        } else {
          const result = await apiClient.saveActivity(payload);
          showToast({
            message: `Sortie enregistrée ! ${formatProgressPoints(result.xpEarned, { signed: true })}.`,
            tone: "success",
          });
        }
        // On part vers le profil : la page vidée ne doit pas renvoyer au choix du sport.
        onLeaving();
        if (
          latestWorkoutRef.current.metrics.recordingSessionId === savedSessionId
        ) {
          latestWorkoutRef.current.resetWorkout();
          finishRequestedAtRef.current = null;
          onCleared();
        }
        // La sortie apparaît en haut de l'historique (y compris hors ligne, en attente de synchronisation).
        navigate("/profil", { state: { profileTab: "activities" } });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Erreur réseau";
        showToast({
          message: `Échec de sauvegarde (${msg}). Sortie conservée en mémoire : réessaie sans fermer l'application.`,
          tone: "error",
        });
        // La fenêtre revient pour permettre un nouvel essai.
        setWorkoutFinishedModal(true);
      } finally {
        savingRef.current = false;
      }
    },
    [playerId, sport, showToast, navigate, onLeaving, onCleared],
  );

  /** « Terminer » met la sortie en pause et demande quoi en faire. */
  const openFinishDialog = useCallback(() => {
    finishRequestedAtRef.current ??= Date.now();
    resumeOnCancelRef.current =
      latestWorkoutRef.current.metrics.status === "recording";
    if (resumeOnCancelRef.current) {
      latestWorkoutRef.current.pauseWorkout(finishRequestedAtRef.current);
    }
    setWorkoutFinishedModal(true);
  }, []);

  return {
    openFinishDialog,
    finishAlerts: {
      finishOpen: workoutFinishedModal,
      deleteOpen: confirmDeleteOpen,
      onFinishDismiss: () => setWorkoutFinishedModal(false),
      onDeleteDismiss: () => setConfirmDeleteOpen(false),
      onCancel: () => {
        finishRequestedAtRef.current = null;
        if (resumeOnCancelRef.current) workout.resumeWorkout();
      },
      onAskDelete: () => setConfirmDeleteOpen(true),
      onSave: () => {
        void handleSaveWorkout(
          workout.finishWorkout(finishRequestedAtRef.current ?? undefined),
        );
      },
      onKeep: () => setWorkoutFinishedModal(true),
      onDelete: () => {
        finishRequestedAtRef.current = null;
        workout.resetWorkout();
        onCleared();
      },
    },
  };
}
