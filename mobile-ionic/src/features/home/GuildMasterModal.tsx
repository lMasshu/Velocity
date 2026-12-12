import React, { useEffect, useState } from "react";
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonModal,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import {
  checkmarkCircleOutline,
  closeOutline,
  flagOutline,
  refreshOutline,
  settingsOutline,
  sparklesOutline,
  warningOutline,
} from "ionicons/icons";
import { coachOutline } from "../../components/customIcons";
import { useNavigate } from "react-router-dom";
import { apiClient, CoachWeeklyReportDto } from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import CoachGoalForm from "../../components/CoachGoalForm";
import "./GuildMasterModal.css";

export interface GuildMasterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** Distance de la semaine en km, à une décimale et avec la virgule : « 18,5 ». */
function formatWeekKilometers(meters: number): string {
  return formatMetricNumber(meters / 1000, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

function formatDurationMinutes(seconds: number): string {
  const mins = Math.round(seconds / 60);
  const hours = Math.floor(mins / 60);
  const remainMins = mins % 60;
  if (hours === 0) return `${remainMins} min`;
  return `${hours} h ${remainMins > 0 ? `${remainMins} min` : ""}`;
}

const raceDateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** « 11 avril 2027 » à partir de « 2027-04-11 », sans décalage de fuseau. */
function formatRaceDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return raceDateFormat.format(new Date(year, month - 1, day));
}

const GuildMasterModal: React.FC<GuildMasterModalProps> = ({
  isOpen,
  onClose,
}) => {
  const navigate = useNavigate();
  const [report, setReport] = useState<CoachWeeklyReportDto | null>(null);
  const [isCoachEnabled, setIsCoachEnabled] = useState(true);
  const [isReportLoading, setIsReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);

  // Charger le bilan à l'ouverture
  useEffect(() => {
    if (!isOpen) return;
    setEditingGoal(false);
    loadWeeklyReport();
  }, [isOpen]);

  const loadWeeklyReport = async () => {
    setIsReportLoading(true);
    setReportError(null);
    try {
      const data = await apiClient.getCoachWeeklyReport();
      setIsCoachEnabled(data.enabled);
      setReport(data.report);
    } catch (err: unknown) {
      setReportError(
        err instanceof Error ? err.message : "Impossible de joindre le Coach.",
      );
    } finally {
      setIsReportLoading(false);
    }
  };

  const handleGoToSettings = () => {
    onClose();
    navigate("/parametres/coach");
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onClose}
      className="guild-master-modal"
    >
      <IonHeader className="top-bar">
        <IonToolbar>
          <div className="guild-master-title-row">
            <IonIcon
              icon={coachOutline}
              className="guild-master-avatar"
              aria-hidden="true"
            />
            <div>
              <IonTitle>Coach</IonTitle>
              <span className="guild-master-subtitle">Bilan hebdomadaire</span>
            </div>
          </div>
          <IonButtons slot="end">
            <IonButton onClick={onClose} aria-label="Fermer">
              <IonIcon icon={closeOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="guild-master-content">
        <div className="guild-master-tab-pane">
          {!isCoachEnabled ? (
            <div className="coach-disabled-card">
              <div className="coach-disabled-icon" aria-hidden="true">
                <IonIcon icon={sparklesOutline} />
              </div>
              <h3>Le Coach est désactivé</h3>
              <p>
                Pour que le Coach analyse tes kilomètres, prépare tes bilans et
                suive tes objectifs, active-le dans tes paramètres.
              </p>
              <button
                type="button"
                onClick={handleGoToSettings}
                className="sq-button-primary coach-settings-btn"
              >
                <IonIcon icon={settingsOutline} aria-hidden="true" />
                Ouvrir les Paramètres
              </button>
            </div>
          ) : isReportLoading ? (
            <div className="coach-loading-pane">
              <IonSpinner name="crescent" />
              <p>Le Coach analyse tes sorties…</p>
            </div>
          ) : reportError ? (
            <div className="coach-error-card">
              <IonIcon icon={warningOutline} className="coach-warning-icon" />
              <h3>Bilan indisponible</h3>
              <p>{reportError}</p>
              <button
                type="button"
                className="sq-button-secondary"
                onClick={loadWeeklyReport}
              >
                <IonIcon icon={refreshOutline} aria-hidden="true" />
                Réessayer
              </button>
            </div>
          ) : report ? (
            <div className="coach-report-container">
              <div className="coach-report-meta">
                <span className="coach-report-badge">
                  Semaine {report.weekNumber} • {report.year}
                </span>
                <button
                  type="button"
                  className="coach-refresh-btn"
                  onClick={loadWeeklyReport}
                  aria-label="Actualiser le bilan"
                >
                  <IonIcon icon={refreshOutline} />
                </button>
              </div>

              {/* Métriques clés */}
              <div className="coach-metrics-grid">
                <div className="coach-metric-card">
                  <span className="coach-metric-val">
                    {formatWeekKilometers(report.summary.totalDistanceMeters)}{" "}
                    <small>km</small>
                  </span>
                  <span className="coach-metric-label">Distance</span>
                </div>
                <div className="coach-metric-card">
                  <span className="coach-metric-val">
                    {formatDurationMinutes(report.summary.totalDurationSeconds)}
                  </span>
                  <span className="coach-metric-label">Temps</span>
                </div>
                <div className="coach-metric-card">
                  <span className="coach-metric-val">
                    {report.summary.activityCount}
                  </span>
                  <span className="coach-metric-label">Sorties</span>
                </div>
                <div className="coach-metric-card">
                  <span className="coach-metric-val">
                    +{report.summary.elevationGainMeters} <small>m</small>
                  </span>
                  <span className="coach-metric-label">D+</span>
                </div>
              </div>

              {/* Objectif suivi, modifiable sans quitter le bilan */}
              {editingGoal ? (
                <section
                  className="coach-goal-editor"
                  aria-labelledby="coach-goal-editor-title"
                >
                  <h3 id="coach-goal-editor-title">Ton objectif</h3>
                  <CoachGoalForm
                    goalText={report.goal.text}
                    raceDate={report.goal.raceDate}
                    onCancel={() => setEditingGoal(false)}
                    onSaved={() => {
                      setEditingGoal(false);
                      // Le bilan est recalculé pour le nouvel objectif.
                      loadWeeklyReport();
                    }}
                  />
                </section>
              ) : report.goal.text || report.goal.raceDate ? (
                <div className="coach-goal-reminder">
                  <IonIcon icon={flagOutline} aria-hidden="true" />
                  <span>
                    Objectif :{" "}
                    {report.goal.text ? `« ${report.goal.text} »` : "course"}
                    {report.goal.raceDate &&
                      ` · le ${formatRaceDate(report.goal.raceDate)}`}
                  </span>
                  <button
                    type="button"
                    aria-label="Modifier l'objectif"
                    onClick={() => setEditingGoal(true)}
                  >
                    Modifier
                  </button>
                </div>
              ) : (
                <div className="coach-goal-reminder is-empty">
                  <IonIcon icon={flagOutline} aria-hidden="true" />
                  <span>
                    Ajoute un objectif pour recevoir des conseils adaptés.
                  </span>
                  <button type="button" onClick={() => setEditingGoal(true)}>
                    Choisir un objectif
                  </button>
                </div>
              )}

              {/* Message du coach */}
              <article className="coach-parchment-card">
                <div className="coach-parchment-header">
                  <span className="coach-parchment-tag">Message du Coach</span>
                </div>
                <div className="coach-parchment-body">
                  {report.reportText.split("\n\n").map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </div>
              </article>

              {report.advice.actions.length > 0 && (
                <section
                  className="coach-advice-card"
                  aria-labelledby="coach-actions-title"
                >
                  <h3 id="coach-actions-title">À faire cette semaine</h3>
                  <ul>
                    {report.advice.actions.map((action) => (
                      <li key={action}>
                        <IonIcon
                          icon={checkmarkCircleOutline}
                          aria-hidden="true"
                        />
                        <span>{action}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {report.advice.warnings.length > 0 && (
                <section
                  className="coach-advice-card is-warning"
                  aria-labelledby="coach-warnings-title"
                >
                  <h3 id="coach-warnings-title">Points d'attention</h3>
                  <ul>
                    {report.advice.warnings.map((warning) => (
                      <li key={warning}>
                        <IonIcon icon={warningOutline} aria-hidden="true" />
                        <span>{warning}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            <div className="coach-empty-card">
              <p>Aucun bilan disponible pour cette semaine.</p>
              <button
                type="button"
                className="sq-button-primary"
                onClick={loadWeeklyReport}
              >
                Générer le bilan
              </button>
            </div>
          )}
        </div>
      </IonContent>
    </IonModal>
  );
};

export default GuildMasterModal;
