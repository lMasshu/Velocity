import React, { useEffect, useState } from "react";
import { IonIcon, IonToggle } from "@ionic/react";
import {
  checkmarkCircle,
  documentTextOutline,
  lockClosedOutline,
} from "ionicons/icons";
import { apiClient, CoachSettingsDto } from "../services/apiClient";
import CoachGoalForm from "./CoachGoalForm";
import "./CoachSettingsSection.css";

const CoachSettingsSection: React.FC = () => {
  const [settings, setSettings] = useState<CoachSettingsDto>({
    coachEnabled: false,
    coachGoalText: null,
    coachRaceDate: null,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [goalsOpen, setGoalsOpen] = useState(false);

  useEffect(() => {
    let isMounted = true;
    apiClient
      .getCoachSettings()
      .then((data) => {
        if (isMounted) {
          setSettings(data);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setLoadFailed(true);
          setError(
            err instanceof Error
              ? err.message
              : "Impossible de charger les paramètres du Maître de Guilde.",
          );
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [loadAttempt]);

  const handleToggle = async (enabled: boolean) => {
    setIsSaving(true);
    setError(null);
    try {
      const updated = await apiClient.updateCoachSettings({
        coachEnabled: enabled,
      });
      setSettings(updated);
      setGoalsOpen(enabled);
      showFeedback(
        enabled ? "Maître de Guilde activé" : "Maître de Guilde désactivé",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de mise à jour");
    } finally {
      setIsSaving(false);
    }
  };

  const showFeedback = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback(null);
    }, 2800);
  };

  return (
    <section className="coach-settings-section" aria-labelledby="coach-heading">
      <div className="settings-section-heading">
        <div className="coach-heading-with-badge">
          <h2 id="coach-heading">Maître de Guilde (Coach IA)</h2>
          <span className="coach-badge-tag">Optionnel</span>
        </div>
        <p>
          Un mentor bienveillant qui analyse vos sorties réelles chaque semaine
          et vous conseille selon votre objectif.
        </p>
      </div>

      <span className="sq-visually-hidden" role="status">
        {isLoading ? "Chargement de vos préférences…" : ""}
      </span>
      <div
        className={`coach-settings-card ${isLoading ? "sq-skeleton-region" : ""}`}
        aria-busy={isLoading}
      >
        {/* Ligne principale Activation */}
        <div className="coach-toggle-row">
          <div className="coach-toggle-info">
            <div className="coach-toggle-icon-wrap" aria-hidden="true">
              <IonIcon icon={documentTextOutline} />
            </div>
            <div>
              <strong className="coach-toggle-title">
                Activer le Maître de Guilde
              </strong>
              <p className="coach-toggle-sub">
                Bilan de progression hebdomadaire selon votre objectif.
              </p>
            </div>
          </div>
          <IonToggle
            checked={settings.coachEnabled}
            disabled={isSaving || isLoading || loadFailed}
            onIonChange={(e) => handleToggle(e.detail.checked)}
            aria-label="Activer le Maître de Guilde"
            className="coach-toggle-switch"
          />
        </div>

        {/* Sélection d'objectif si activé */}
        <button
          className="coach-goals-toggle"
          type="button"
          disabled={!settings.coachEnabled || isLoading || loadFailed}
          aria-expanded={goalsOpen && settings.coachEnabled}
          aria-controls="coach-goals"
          onClick={() => setGoalsOpen((open) => !open)}
        >
          Objectifs sportifs
        </button>
        {settings.coachEnabled && goalsOpen && (
          <div id="coach-goals" className="coach-goals-container">
            <h3 className="coach-goals-title">Votre objectif</h3>
            <p className="coach-goals-sub">
              Le bilan de la semaine vous donne des conseils concrets pour
              l'atteindre, à partir de vos sorties.
            </p>
            <CoachGoalForm
              goalText={settings.coachGoalText}
              raceDate={settings.coachRaceDate}
              onSaved={(updated) => {
                setSettings(updated);
                showFeedback("Objectif enregistré");
              }}
            />
          </div>
        )}

        {/* Bannière de confidentialité et sobriété de stockage */}
        <div className="coach-privacy-banner">
          <IonIcon
            icon={lockClosedOutline}
            className="coach-privacy-icon"
            aria-hidden="true"
          />
          <p>
            <strong>Sobriété & respect de votre vie privée :</strong> les bilans
            sont calculés à la demande à partir de vos sorties enregistrées, un
            seul par semaine. Le traitement est effectué en local par le modèle
            Ollama.
          </p>
        </div>

        {/* Messages de retour visuel */}
        {feedback && (
          <div className="coach-feedback-banner" role="status">
            <IonIcon icon={checkmarkCircle} aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        )}

        {error && (
          <div className="coach-error-banner" role="alert">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                setIsLoading(true);
                setError(null);
                setLoadFailed(false);
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              Réessayer
            </button>
          </div>
        )}
      </div>
    </section>
  );
};

export default CoachSettingsSection;
