import React, { useEffect, useState } from "react";
import { IonModal, IonSpinner, IonIcon } from "@ionic/react";
import {
  diceOutline,
  repeatOutline,
  locationOutline,
  navigateOutline,
  closeOutline,
  walkOutline,
  bicycleOutline,
  checkmarkOutline,
  trendingUpOutline,
  timeOutline,
} from "ionicons/icons";
import type mapboxgl from "mapbox-gl";
import {
  generateRandomQuest,
  GeneratedQuest,
  QuestType,
  QuestPoiUnavailableError,
} from "../services/questGenerator";
import { TransportProfile } from "../services/mapboxDirections";
import { apiClient, type DailyQuestAttempt } from "../services/apiClient";
import "./QuestGeneratorModal.css";

interface QuestGeneratorModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  userLocation: [number, number] | null;
  currentMode: TransportProfile;
  mapboxToken?: string;
  mapInstance?: mapboxgl.Map | null;
  onAcceptQuest: (quest: GeneratedQuest) => Promise<void>;
}

export const QuestGeneratorModal: React.FC<QuestGeneratorModalProps> = ({
  isOpen,
  onDismiss,
  userLocation,
  currentMode,
  mapboxToken,
  mapInstance,
  onAcceptQuest,
}) => {
  const [selectedType, setSelectedType] = useState<QuestType>("loop");
  const [targetDistance, setTargetDistance] = useState<number>(3);
  const [selectedProfile, setSelectedProfile] =
    useState<TransportProfile>(currentMode);
  const [loading, setLoading] = useState<boolean>(false);
  const [generatedQuest, setGeneratedQuest] = useState<GeneratedQuest | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<DailyQuestAttempt | null>(null);
  const [checkingQuota, setCheckingQuota] = useState(true);
  const [quotaError, setQuotaError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    setCheckingQuota(true);
    setQuotaError(false);
    void apiClient
      .getDailyQuest()
      .then(
        (quest) => {
          if (current) setAttempt(quest);
        },
        () => {
          if (current) setQuotaError(true);
        },
      )
      .finally(() => {
        if (current) setCheckingQuota(false);
      });
    return () => {
      current = false;
    };
  }, [isOpen, refresh]);

  const handleGenerate = async () => {
    setLoading(true);
    setErrorMsg(null);
    setGeneratedQuest(null);

    try {
      if (!userLocation && selectedType !== "distance") {
        setErrorMsg("Attendez une position GPS pour préparer cette quête.");
        return;
      }
      const quest = await generateRandomQuest({
        userLocation: userLocation ?? [0, 0],
        preferredType: selectedType,
        targetDistanceKm: targetDistance,
        profile: selectedProfile,
        mapboxToken,
        mapInstance,
      });
      if (quest.type !== "distance" && quest.route.source === "offline-line") {
        setErrorMsg(
          "Aucun tracé praticable disponible. Réessayez ou choisissez le défi de distance.",
        );
        return;
      }
      setGeneratedQuest(quest);
    } catch (err) {
      if (err instanceof QuestPoiUnavailableError) {
        setErrorMsg(err.message);
        return;
      }
      console.error("Erreur lors de la génération de la quête :", err);
      setErrorMsg(
        "Impossible de générer le tracé. Veuillez vérifier votre connexion.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAccept = async (): Promise<void> => {
    if (!generatedQuest || loading) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await onAcceptQuest(generatedQuest);
      setGeneratedQuest(null);
      onDismiss();
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : "Démarrage impossible.",
      );
      setRefresh((value) => value + 1);
    } finally {
      setLoading(false);
    }
  };

  const abandonPrevious = async (): Promise<void> => {
    if (attempt?.status !== "active" || loading) return;
    setLoading(true);
    try {
      await apiClient.finishDailyQuest(attempt.id);
      setErrorMsg(null);
      setRefresh((value) => value + 1);
    } catch {
      setErrorMsg("Impossible d’abandonner la tentative. Réessayez.");
    } finally {
      setLoading(false);
    }
  };

  const getDifficultyLabel = (diff: GeneratedQuest["difficulty"]) => {
    switch (diff) {
      case "easy":
        return "Facile";
      case "medium":
        return "Modéré";
      case "hard":
        return "Difficile";
      case "epic":
        return "Expert";
    }
  };

  const getTypeLabel = (type: QuestType) => {
    switch (type) {
      case "loop":
        return "Boucle";
      case "poi":
        return "Découverte";
      case "distance":
        return "Défi de distance";
      case "linear":
        return "Itinéraire";
    }
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onDismiss}
      className="quest-generator-modal"
    >
      <div className="quest-modal-container">
        <header className="quest-modal-header">
          <div className="quest-modal-title-group">
            <h2 className="quest-modal-title">Quêtes du jour</h2>
            <p className="quest-modal-subtitle">Choisissez votre objectif</p>
          </div>
          <button
            type="button"
            className="quest-modal-close-btn"
            onClick={onDismiss}
            aria-label="Fermer"
          >
            <IonIcon icon={closeOutline} />
          </button>
        </header>

        <div className="quest-modal-body">
          {checkingQuota && <p role="status">Chargement des quêtes…</p>}
          {quotaError && (
            <p role="alert">
              État des quêtes indisponible.{" "}
              <button
                type="button"
                onClick={() => setRefresh((value) => value + 1)}
              >
                Réessayer
              </button>
            </p>
          )}
          {!checkingQuota && attempt?.status === "completed" && (
            <p>Vous avez déjà réussi une quête aujourd’hui.</p>
          )}
          {!checkingQuota && attempt?.status === "active" && (
            <p>
              Une tentative est déjà en cours.{" "}
              <button
                type="button"
                disabled={loading}
                onClick={() => void abandonPrevious()}
              >
                Abandonner la tentative
              </button>
            </p>
          )}
          {errorMsg && (
            <div role="alert" className="quest-error-banner">
              {errorMsg}
            </div>
          )}
          {!checkingQuota &&
            !quotaError &&
            (!attempt || attempt.status === "abandoned") && (
              <>
                <section className="quest-section">
                  <span className="quest-section-label">Type de quête</span>
                  <div className="quest-chips-row">
                    <button
                      type="button"
                      className={`quest-chip ${selectedType === "loop" ? "active" : ""}`}
                      onClick={() => setSelectedType("loop")}
                    >
                      <IonIcon icon={repeatOutline} />
                      <span>Boucle</span>
                    </button>
                    <button
                      type="button"
                      className={`quest-chip ${selectedType === "poi" ? "active" : ""}`}
                      onClick={() => setSelectedType("poi")}
                    >
                      <IonIcon icon={locationOutline} />
                      <span>Découverte</span>
                    </button>
                    <button
                      type="button"
                      className={`quest-chip ${selectedType === "distance" ? "active" : ""}`}
                      onClick={() => setSelectedType("distance")}
                    >
                      <IonIcon icon={navigateOutline} />
                      <span>Défi de distance</span>
                    </button>
                  </div>
                </section>

                <section className="quest-section">
                  <span className="quest-section-label">Distance cible</span>
                  <div className="quest-distance-buttons">
                    {[1.5, 3, 5, 8].map((dist) => (
                      <button
                        key={dist}
                        type="button"
                        className={`quest-dist-btn ${targetDistance === dist ? "active" : ""}`}
                        onClick={() => setTargetDistance(dist)}
                      >
                        <span className="dist-val">{dist} km</span>
                        <span className="dist-desc">
                          {dist === 1.5
                            ? "Courte"
                            : dist === 3
                              ? "Moyenne"
                              : dist === 5
                                ? "Longue"
                                : "Défi"}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="quest-section">
                  <span className="quest-section-label">Activité</span>
                  <div className="quest-chips-row">
                    <button
                      type="button"
                      className={`quest-chip ${selectedProfile === "pedestrian" ? "active" : ""}`}
                      onClick={() => setSelectedProfile("pedestrian")}
                    >
                      <IonIcon icon={walkOutline} />
                      <span>À pied</span>
                    </button>
                    <button
                      type="button"
                      className={`quest-chip ${selectedProfile === "bicycle" ? "active" : ""}`}
                      onClick={() => setSelectedProfile("bicycle")}
                    >
                      <IonIcon icon={bicycleOutline} />
                      <span>À vélo</span>
                    </button>
                  </div>
                </section>

                <button
                  type="button"
                  className="quest-generate-btn"
                  onClick={handleGenerate}
                  disabled={loading}
                >
                  {loading ? (
                    <IonSpinner
                      name="crescent"
                      style={{ width: 18, height: 18, color: "#fff" }}
                    />
                  ) : (
                    <>
                      <IonIcon icon={diceOutline} />
                      <span>
                        {selectedType === "distance"
                          ? "Préparer le défi"
                          : generatedQuest
                            ? "Générer un autre tracé"
                            : "Calculer le tracé"}
                      </span>
                    </>
                  )}
                </button>

                {generatedQuest && (
                  <article className="generated-quest-card">
                    <div className="quest-card-top">
                      <div className="quest-badges-group">
                        <span className="rpg-badge">
                          {getTypeLabel(generatedQuest.type)}
                        </span>
                        <span className="rpg-badge">
                          {getDifficultyLabel(generatedQuest.difficulty)}
                        </span>
                      </div>
                    </div>

                    <h3 className="quest-card-title">{generatedQuest.title}</h3>
                    <p className="quest-card-desc">
                      {generatedQuest.description}
                    </p>

                    {generatedQuest.targetPoiName && (
                      <div className="quest-poi-highlight">
                        <IonIcon icon={locationOutline} />
                        <span>
                          Destination :{" "}
                          <strong>{generatedQuest.targetPoiName}</strong>
                        </span>
                      </div>
                    )}

                    <div className="quest-metrics-row">
                      <div className="quest-metric-box">
                        <span className="m-label">Distance</span>
                        <span className="m-value">
                          {generatedQuest.route.distanceKm} km
                        </span>
                      </div>
                      <div className="quest-metric-box">
                        <span className="m-label">Durée est.</span>
                        <span className="m-value">
                          <IonIcon icon={timeOutline} className="mini-icon" />
                          {generatedQuest.route.durationMinutes} min
                        </span>
                      </div>
                      <div className="quest-metric-box">
                        <span className="m-label">Dénivelé</span>
                        <span className="m-value d-plus">
                          <IonIcon
                            icon={trendingUpOutline}
                            className="mini-icon"
                          />
                          +{generatedQuest.route.elevationGain ?? 0}m
                        </span>
                      </div>
                    </div>

                    <div className="quest-card-actions">
                      <button
                        type="button"
                        className="quest-accept-btn"
                        onClick={() => void handleAccept()}
                        disabled={
                          loading || selectedType !== generatedQuest.type
                        }
                      >
                        <IonIcon icon={checkmarkOutline} />
                        <span>Démarrer cette quête</span>
                      </button>
                    </div>
                  </article>
                )}
              </>
            )}
        </div>
      </div>
    </IonModal>
  );
};

export default QuestGeneratorModal;
