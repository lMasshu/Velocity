import React, { useId, useState } from "react";
import {
  apiClient,
  COACH_GOAL_MAX_LENGTH,
  CoachSettingsDto,
} from "../services/apiClient";
import "./CoachGoalForm.css";

/** Exemples qui remplissent le champ : le joueur peut ensuite les préciser. */
const GOAL_SHORTCUTS = [
  "Garder la forme",
  "Courir 5 km sans m'arrêter",
  "Courir un 10 km",
  "Courir un semi-marathon",
  "Courir un marathon",
  "Marcher 30 minutes par jour",
];

/** Date du jour au format AAAA-MM-JJ, dans le fuseau du téléphone. */
function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export interface CoachGoalFormProps {
  /** Objectif enregistré, point de départ du brouillon. */
  goalText: string | null;
  raceDate: string | null;
  onSaved: (settings: CoachSettingsDto) => void;
  /** Affiche un bouton « Annuler » (édition depuis le bilan). */
  onCancel?: () => void;
}

/**
 * Objectif libre du Maître de Guilde et date de course facultative. Utilisé dans les
 * Paramètres et directement dans le bilan hebdomadaire ; le serveur peut refuser
 * l'objectif (détournement, sujet médical…) et son message s'affiche sous le formulaire.
 */
const CoachGoalForm: React.FC<CoachGoalFormProps> = ({
  goalText: savedText,
  raceDate: savedDate,
  onSaved,
  onCancel,
}) => {
  // Les onglets Ionic restent montés : les identifiants doivent être uniques par formulaire.
  const id = useId();
  const [goalText, setGoalText] = useState(savedText ?? "");
  const [raceDate, setRaceDate] = useState(savedDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const changed =
    goalText.trim() !== (savedText ?? "") || raceDate !== (savedDate ?? "");

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!changed || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const updated = await apiClient.updateCoachSettings({
        coachGoalText: goalText.trim() || null,
        coachRaceDate: raceDate || null,
      });
      setGoalText(updated.coachGoalText ?? "");
      setRaceDate(updated.coachRaceDate ?? "");
      onSaved(updated);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'enregistrer l'objectif.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      className="coach-goal-form"
      aria-label="Objectif sportif"
      onSubmit={save}
    >
      <label className="coach-goal-label" htmlFor={`${id}-text`}>
        Objectif
      </label>
      <textarea
        id={`${id}-text`}
        className="coach-goal-input"
        rows={2}
        maxLength={COACH_GOAL_MAX_LENGTH}
        placeholder="Ex. : courir mon premier marathon en moins de 4 h"
        value={goalText}
        disabled={isSaving}
        aria-describedby={`${id}-count`}
        onChange={(e) => {
          setGoalText(e.target.value);
          setError(null);
        }}
      />
      <span id={`${id}-count`} className="coach-goal-count">
        {goalText.length}/{COACH_GOAL_MAX_LENGTH}
      </span>

      <div
        className="coach-goal-shortcuts"
        role="group"
        aria-label="Exemples d'objectifs"
      >
        {GOAL_SHORTCUTS.map((shortcut) => (
          <button
            key={shortcut}
            type="button"
            className="coach-goal-chip"
            aria-pressed={goalText.trim() === shortcut}
            disabled={isSaving}
            onClick={() => {
              setGoalText(shortcut);
              setError(null);
            }}
          >
            {shortcut}
          </button>
        ))}
      </div>

      <label className="coach-goal-label" htmlFor={`${id}-date`}>
        Date de la course <span>(facultatif)</span>
      </label>
      <input
        id={`${id}-date`}
        className="coach-goal-input coach-goal-date"
        type="date"
        min={todayIso()}
        value={raceDate}
        disabled={isSaving}
        onChange={(e) => {
          setRaceDate(e.target.value);
          setError(null);
        }}
      />

      {error && (
        <p className="coach-goal-error" role="alert">
          {error}
        </p>
      )}

      <div className="coach-goal-buttons">
        <button
          type="submit"
          className="coach-goal-save"
          disabled={isSaving || !changed}
        >
          Enregistrer l'objectif
        </button>
        {onCancel && (
          <button
            type="button"
            className="coach-goal-cancel"
            disabled={isSaving}
            onClick={onCancel}
          >
            Annuler
          </button>
        )}
      </div>
    </form>
  );
};

export default CoachGoalForm;
