import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  IonButton,
  IonContent,
  IonIcon,
  IonPage,
  useIonViewDidEnter,
} from "@ionic/react";
import { useNavigate } from "react-router-dom";
import { chatbubbleEllipsesOutline, playCircle } from "ionicons/icons";
import TopBar from "../components/TopBar";
import ActivityTrace from "../components/ActivityTrace";
import GuildMasterModal from "../components/GuildMasterModal";
import {
  recordEntryPath,
  useWorkoutInProgress,
} from "../hooks/useWorkoutInProgress";
import { useAuth } from "../auth/authContext";
import type { LiveRaid } from "../data/liveRaid";
import { ActivityDto, apiClient } from "../services/apiClient";
import {
  formatActiveDuration,
  periodRange,
  PeriodTotals,
} from "../services/activityStats";
import {
  formatPaceOrSpeed,
  formatStartedAt,
  sportLabel,
} from "../services/friendActivityFormat";
import {
  greetingName,
  latestActivity,
  weekTotals,
} from "../services/homeOverview";
import {
  getLocalActivities,
  RAID_RECEIPT,
  WORKOUT_OUTBOX_CHANGED,
} from "../services/workoutOutbox";
import { levelProgress } from "../services/playerLevel";
import "./Home.css";
import { formatMetricNumber } from "../services/formatMetricNumber";

interface HomeOverview {
  status: "loading" | "ready" | "error";
  week: PeriodTotals | null;
  lastActivity: ActivityDto | null;
}

const Home: React.FC = () => {
  const navigate = useNavigate();
  const { player } = useAuth();
  const playerId = player?.id;
  const [raid, setRaid] = useState<LiveRaid | null | "error">();
  const [isCoachOpen, setIsCoachOpen] = useState(false);
  const [overview, setOverview] = useState<HomeOverview>({
    status: "loading",
    week: null,
    lastActivity: null,
  });
  // XP relue sur le serveur : le niveau suit les sorties enregistrées depuis la connexion.
  const [freshAccount, setFreshAccount] = useState<{
    id: string;
    experience: number;
  } | null>(null);
  // Seule la réponse du dernier chargement est affichée.
  const requestRef = useRef(0);

  const workoutInProgress = useWorkoutInProgress();

  // Choix du sport avant une nouvelle sortie, ou retour à celle en cours.
  const handleStartWorkout = () => {
    navigate(recordEntryPath(workoutInProgress));
  };

  const loadOverview = useCallback(async () => {
    if (!playerId) return;
    const request = ++requestRef.current;
    void apiClient.listRaids("active", false).then(
      (raids) => {
        if (request === requestRef.current)
          setRaid(raids.find((item) => item.status === "active") ?? null);
      },
      () => {
        if (request === requestRef.current) setRaid("error");
      },
    );
    // Sans réponse du serveur, le niveau reste celui du compte connecté.
    void apiClient.getCurrentPlayer().then(
      (account) => {
        if (request === requestRef.current)
          setFreshAccount({ id: account.id, experience: account.experience });
      },
      () => undefined,
    );
    const range = periodRange("week", new Date());
    const local = await getLocalActivities(playerId).catch(
      (): ActivityDto[] => [],
    );
    try {
      const [summaries, remote] = await Promise.all([
        apiClient.getActivitySummaries(range.from, range.to),
        apiClient.getPlayerActivities(),
      ]);
      if (request !== requestRef.current) return;
      setOverview({
        status: "ready",
        week: weekTotals(summaries, local, range),
        lastActivity: latestActivity(local, remote),
      });
    } catch {
      if (request !== requestRef.current) return;
      // Hors ligne : la dernière sortie gardée sur l'appareil reste visible.
      setOverview({
        status: "error",
        week: null,
        lastActivity: latestActivity(local, []),
      });
    }
  }, [playerId]);

  useEffect(() => {
    void loadOverview();
    const reload = (): void => void loadOverview();
    window.addEventListener(WORKOUT_OUTBOX_CHANGED, reload);
    window.addEventListener(RAID_RECEIPT, reload);
    return () => {
      window.removeEventListener(WORKOUT_OUTBOX_CHANGED, reload);
      window.removeEventListener(RAID_RECEIPT, reload);
    };
  }, [loadOverview]);

  // Retour sur l'accueil après une sortie : chiffres à jour.
  useIonViewDidEnter(() => {
    void loadOverview();
  });

  const retryOverview = (): void => {
    setOverview((current) => ({ ...current, status: "loading" }));
    void loadOverview();
  };

  const { status, week, lastActivity } = overview;
  const isLoading = status === "loading";
  // Même règle que le profil et l'API : niveau = XP / 1000 + 1.
  const experience =
    freshAccount && freshAccount.id === player?.id
      ? freshAccount.experience
      : player?.experience;
  const level = player ? levelProgress(experience ?? 0).level : null;

  return (
    <IonPage>
      <TopBar title="Stride Quest" />

      <IonContent fullscreen className="sq-home-page-content">
        <main className="sq-home-container">
          {/* En-tête : Salutation & Niveau (Maquette Page 1) */}
          <header className="sq-home-greeting">
            <div className="sq-home-greeting-text">
              <span className="sq-home-greeting-sub">
                {player
                  ? `Bonjour ${greetingName(player.username)}`
                  : "Bonjour"}
              </span>
              <h1 className="sq-home-greeting-title">Prêt à bouger ?</h1>
            </div>
            {level !== null && (
              <div
                className="sq-home-level-badge"
                role="img"
                aria-label={`Niveau ${level}`}
              >
                Niv. {level}
              </div>
            )}
          </header>

          {/* Grand Bouton Hero : Démarrer une sortie (Maquette Page 1) */}
          <div
            className="sq-home-start-hero"
            onClick={handleStartWorkout}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleStartWorkout();
              }
            }}
          >
            <div className="sq-start-hero-text">
              <h2 className="sq-start-hero-title">Démarrer une sortie</h2>
              <p className="sq-start-hero-sub">Enregistrement en un geste</p>
            </div>
            <IonIcon icon={playCircle} className="sq-start-hero-play-icon" />
          </div>

          {/* Section Cette Semaine (Maquette Page 1 : 3 métriques) */}
          <section
            className={`sq-card sq-home-week-card${isLoading ? " sq-skeleton-region" : ""}`}
            aria-label="Cette semaine"
            aria-busy={isLoading}
          >
            <div className="sq-week-header">
              <h2 className="sq-week-title">Cette semaine</h2>
            </div>
            {isLoading && (
              <span className="sq-visually-hidden" role="status">
                Chargement de ta semaine…
              </span>
            )}
            {status === "error" ? (
              <div className="sq-home-state" role="alert">
                <p>Impossible de charger ta semaine.</p>
                <IonButton size="small" fill="outline" onClick={retryOverview}>
                  Réessayer
                </IonButton>
              </div>
            ) : (
              <div className="sq-week-grid">
                <div className="sq-week-metric">
                  <span className="sq-week-val sq-tabular">
                    {formatMetricNumber(week?.distanceKm ?? 0)} km
                  </span>
                  <span className="sq-week-lbl">Distance</span>
                </div>
                <div className="sq-week-metric">
                  <span className="sq-week-val sq-tabular">
                    {formatActiveDuration(week?.durationSeconds ?? 0)}
                  </span>
                  <span className="sq-week-lbl">Temps</span>
                </div>
                <div className="sq-week-metric">
                  <span className="sq-week-val sq-tabular">
                    {formatMetricNumber(week?.elevationMeters ?? 0)} m
                  </span>
                  <span className="sq-week-lbl">Dénivelé</span>
                </div>
              </div>
            )}
          </section>

          {/* Maître de Guilde (Coach IA) */}
          <section
            className="sq-card sq-card-interactive sq-home-coach-card"
            aria-label="Maître de Guilde"
            onClick={() => setIsCoachOpen(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setIsCoachOpen(true);
              }
            }}
          >
            <div className="sq-home-coach-content">
              <span className="sq-home-coach-avatar" aria-hidden="true">
                🧙‍♂️
              </span>
              <div className="sq-home-coach-text">
                <div className="sq-home-coach-heading-line">
                  <h2 className="sq-home-coach-title">Maître de Guilde</h2>
                  <span className="sq-home-coach-pill">Coach IA</span>
                </div>
                <p className="sq-home-coach-desc">
                  Bilan de progression hebdomadaire & salon de discussion
                </p>
              </div>
              <IonIcon
                icon={chatbubbleEllipsesOutline}
                className="sq-home-coach-action-icon"
                aria-hidden="true"
              />
            </div>
          </section>

          {/* Dernière sortie (Maquette Page 1) */}
          {lastActivity ? (
            <section
              className="sq-card sq-card-interactive sq-home-last-activity-card"
              aria-label="Dernière sortie"
              onClick={handleStartWorkout}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleStartWorkout();
                }
              }}
            >
              <div className="sq-last-activity-header">
                <span className="sq-last-activity-name">
                  Dernière sortie • {sportLabel(lastActivity.activityType)}
                </span>
                {lastActivity.pendingSync ? (
                  <span className="sq-last-activity-pts">
                    En attente d'envoi
                  </span>
                ) : (
                  // XP fixée par le serveur à l'enregistrement de la sortie.
                  lastActivity.xpEarned !== undefined && (
                    <span className="sq-last-activity-pts">
                      +{formatMetricNumber(lastActivity.xpEarned)} pts
                    </span>
                  )
                )}
              </div>
              <span className="sq-last-activity-date">
                {formatStartedAt(lastActivity.startedAt, new Date())}
              </span>

              <ActivityTrace
                coordinates={lastActivity.coordinates ?? []}
                label={`Tracé de la dernière sortie : ${sportLabel(lastActivity.activityType)}`}
              />

              <div className="sq-last-activity-stats-row">
                <div className="sq-last-stat">
                  <span className="sq-last-stat-val sq-tabular">
                    {formatMetricNumber(lastActivity.distanceMeters / 1000, {
                      maximumFractionDigits: 2,
                    })}{" "}
                    km
                  </span>
                  <span className="sq-last-stat-lbl">Distance</span>
                </div>
                <div className="sq-last-stat">
                  <span className="sq-last-stat-val sq-tabular">
                    {formatActiveDuration(lastActivity.durationSeconds)}
                  </span>
                  <span className="sq-last-stat-lbl">Temps</span>
                </div>
                <div className="sq-last-stat">
                  <span className="sq-last-stat-val sq-tabular">
                    {formatPaceOrSpeed(
                      lastActivity.activityType,
                      lastActivity.distanceMeters,
                      lastActivity.durationSeconds,
                    )}
                  </span>
                  <span className="sq-last-stat-lbl">
                    {lastActivity.activityType === "bike"
                      ? "Vitesse moy."
                      : "Allure moy."}
                  </span>
                </div>
              </div>
            </section>
          ) : isLoading ? (
            <section
              className="sq-card sq-home-last-activity-card sq-home-last-activity-skeleton sq-skeleton-region"
              aria-label="Dernière sortie"
              aria-busy="true"
            >
              <span className="sq-visually-hidden" role="status">
                Chargement de ta dernière sortie…
              </span>
            </section>
          ) : (
            status === "ready" && (
              <section
                className="sq-card sq-home-last-activity-card"
                aria-label="Dernière sortie"
              >
                <div className="sq-last-activity-header">
                  <span className="sq-last-activity-name">Dernière sortie</span>
                </div>
                <p className="sq-home-state">
                  Aucune sortie pour l'instant. Lance ta première avec «
                  Démarrer une sortie ».
                </p>
              </section>
            )
          )}

          <section
            className="sq-card sq-home-boss-preview"
            aria-label="Raid en cours"
          >
            {raid && raid !== "error" ? (
              <>
                <div className="sq-home-boss-header">
                  <span className="sq-home-boss-title">
                    Boss en cours • {raid.name}
                  </span>
                  <span className="sq-home-boss-percent sq-tabular">
                    {Math.round(
                      (100 * raid.currentHealth) / Math.max(1, raid.maxHealth),
                    )}{" "}
                    %
                  </span>
                </div>
                <div className="sq-home-boss-bar">
                  <div
                    className="sq-home-boss-fill"
                    style={{
                      width: `${(100 * raid.currentHealth) / Math.max(1, raid.maxHealth)}%`,
                    }}
                  />
                </div>
                <span className="sq-home-boss-sub">
                  {raid.currentHealth} / {raid.maxHealth} PV
                </span>
                <IonButton
                  fill="clear"
                  onClick={() => navigate(`/defis#raid-${raid.id}`)}
                >
                  Voir le raid
                </IonButton>
              </>
            ) : (
              <span className="sq-home-boss-sub">
                {raid === null
                  ? "Aucun raid actif"
                  : raid === "error"
                    ? "Raid indisponible"
                    : "Chargement du raid…"}
              </span>
            )}
          </section>
        </main>
      </IonContent>

      <GuildMasterModal
        isOpen={isCoachOpen}
        onClose={() => setIsCoachOpen(false)}
      />
    </IonPage>
  );
};

export default Home;
