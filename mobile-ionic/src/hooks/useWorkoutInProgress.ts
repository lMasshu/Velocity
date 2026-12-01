import { useSyncExternalStore } from "react";

/** Page intermédiaire de choix du sport, avant une nouvelle sortie. */
export const NEW_WORKOUT_PATH = "/enregistrer/sport";
/** Page d'enregistrement (carte et statistiques). */
export const RECORDING_PATH = "/enregistrer";

let inProgress = false;
const listeners = new Set<() => void>();

/**
 * Publié par la page d'enregistrement : une sortie ou une quête est en cours
 * (chrono lancé, en pause ou en attente d'enregistrement).
 */
export function setWorkoutInProgress(value: boolean): void {
  if (value === inProgress) return;
  inProgress = value;
  for (const listener of listeners) listener();
}

export function isWorkoutInProgress(): boolean {
  return inProgress;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Une sortie est-elle en cours ? Se met à jour dès que la page d'enregistrement change d'état. */
export function useWorkoutInProgress(): boolean {
  return useSyncExternalStore(subscribe, isWorkoutInProgress);
}

/**
 * Où mène « Enregistrer » : la sortie en cours s'il y en a une,
 * sinon le choix du sport.
 */
export function recordEntryPath(workoutInProgress: boolean): string {
  return workoutInProgress ? RECORDING_PATH : NEW_WORKOUT_PATH;
}
