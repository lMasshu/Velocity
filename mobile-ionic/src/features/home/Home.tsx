import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  IonContent,
  IonIcon,
  IonPage,
  useIonViewDidEnter,
} from "@ionic/react";
import { Link, useNavigate } from "react-router-dom";
import { documentTextOutline, playCircle } from "ionicons/icons";
import { coachOutline } from "../../components/customIcons";
import TopBar from "../../components/TopBar";
import AbbreviatedText from "../../components/AbbreviatedText";
import ActivityTrace from "../../components/ActivityTrace";
import GuildMasterModal from "./GuildMasterModal";
import {
  recordEntryPath,
  useWorkoutInProgress,
} from "../../hooks/useWorkoutInProgress";
import { useAuth } from "../../auth/authContext";
import type { LiveRaid } from "../../data/liveRaid";
import { ActivityDto, apiClient } from "../../services/apiClient";
import {
  formatActiveDuration,
  periodRange,
  PeriodTotals,
  usesSpeed,
} from "../../services/activityStats";
import {
  formatPaceOrSpeed,
  formatStartedAt,
  sportLabel,
} from "../../services/friendActivityFormat";
import { greetingName, latestActivity, weekTotals } from "./homeOverview";
import {
  getLocalActivities,
  RAID_RECEIPT,
  WORKOUT_OUTBOX_CHANGED,
} from "../../services/workoutOutbox";
import { levelProgress } from "../../services/playerLevel";
import "./Home.css";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { formatProgressPoints } from "../../services/progressPoints";
import {
  collectiveChallengeScope,
  collectiveChallengeTitle,
  collectiveProgress,
  collectiveProgressLabel,
  collectiveProgressValueText,
  formatChallengePoints,
} from "../../services/collectiveChallenge";

interface HomeOverview {
  status: "loading" | "ready" | "error";
  week: PeriodTotals | null;
  lastActivity: ActivityDto | null;
}

/**
 * Défi collectif mis en avant sur l'accueil. La vue active de l'API renvoie les
 * défis de toutes les régions et garde un défi de cycle atteint jusqu'à son
 * échéance : le défi national passe donc en premier, en cours ou atteint (la
 * carte affiche alors 100 %), plutôt qu'une région prise au hasard de la liste.
 * Sans lui, le premier défi en cours, sinon aucun.
 */
function featuredChallenge(raids: LiveRaid[]): LiveRaid | null {
  const isNational = (raid: LiveRaid) =>
    collectiveChallengeScope(raid) === "national";
  const isRunning = (raid: LiveRaid) => raid.status === "active";

  return (
    raids.find((raid) => isNational(raid) && isRunning(raid)) ??
    raids.find((raid) => isNational(raid) && raid.status === "completed") ??
    raids.find(isRunning) ??
    null
  );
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
  // Le lien « Dernière sortie » est nommé par aria-label, qui remplace son contenu :
  // le gain en toutes lettres lui est donc associé en description.
  const lastActivityPointsId = useId();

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
        if (request === requestRef.current) setRaid(featuredChallenge(raids));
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
  // Points de progression fixés par le serveur à l'enregistrement : aucun tant que la sortie attend l'envoi.
  const lastActivityPoints =
    lastActivity && !lastActivity.pendingSync
      ? lastActivity.xpEarned
      : undefined;
  // Même règle que le profil et l'API : niveau = XP / 1000 + 1.
  const experience =
    freshAccount && freshAccount.id === player?.id
      ? freshAccount.experience
      : player?.experience;
  const level = player ? levelProgress(experience ?? 0).level : null;
  // Mêmes calculs que le serveur : la barre se remplit avec les points atteints ensemble.
  const challenge = raid && raid !== "error" ? raid : null;
  const challengeProgress = challenge ? collectiveProgress(challenge) : null;

  return (
    <IonPage>
      <TopBar />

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
            className={`sq-card sq-home-week-card${isLoading ? " sq-skeleton-region" : " sq-content-in"}`}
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
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={retryOverview}
                >
                  Réessayer
                </button>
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

          {/* Coach : bilan hebdomadaire */}
          <section
            className="sq-card sq-card-interactive sq-home-coach-card"
            aria-label="Coach"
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
              <IonIcon
                icon={coachOutline}
                className="sq-home-coach-avatar"
                aria-hidden="true"
              />
              <div className="sq-home-coach-text">
                <h2 className="sq-home-coach-title">Coach</h2>
                <p className="sq-home-coach-desc">
                  Bilan de progression hebdomadaire
                </p>
              </div>
              <IonIcon
                icon={documentTextOutline}
                className="sq-home-coach-action-icon"
                aria-hidden="true"
              />
            </div>
          </section>

          {/* Dernière sortie (Maquette Page 1) */}
          {lastActivity ? (
            <Link
              className="sq-card sq-card-interactive sq-home-last-activity-card"
              aria-label="Dernière sortie"
              aria-describedby={
                lastActivityPoints === undefined
                  ? undefined
                  : lastActivityPointsId
              }
              to={`/activites/${encodeURIComponent(lastActivity.id)}?depuis=accueil`}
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
                  lastActivityPoints !== undefined && (
                    <span
                      className="sq-last-activity-pts"
                      id={lastActivityPointsId}
                    >
                      <AbbreviatedText
                        short={formatProgressPoints(lastActivityPoints, {
                          form: "short",
                          signed: true,
                        })}
                        long={formatProgressPoints(lastActivityPoints, {
                          signed: true,
                        })}
                      />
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
                    {usesSpeed(lastActivity.activityType)
                      ? "Vitesse moy."
                      : "Allure moy."}
                  </span>
                </div>
              </div>
            </Link>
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
            aria-label="Défi collectif en cours"
          >
            {challenge && challengeProgress ? (
              <>
                <div className="sq-home-boss-header">
                  <span className="sq-home-boss-title">
                    {collectiveChallengeTitle(challenge)}
                  </span>
                  <span
                    className={`sq-home-boss-percent sq-home-boss-percent--${collectiveChallengeScope(challenge)} sq-tabular`}
                  >
                    {formatMetricNumber(challengeProgress.percent)}&nbsp;%
                  </span>
                </div>
                <div
                  className="sq-home-boss-bar"
                  role="progressbar"
                  aria-label={collectiveProgressLabel(challenge)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={challengeProgress.percent}
                  aria-valuetext={collectiveProgressValueText(
                    challengeProgress,
                  )}
                >
                  {/* Même teinte que la carte de l'onglet Défis, selon la portée. */}
                  <div
                    className={`sq-home-boss-fill sq-home-boss-fill--${collectiveChallengeScope(challenge)}`}
                    style={{ width: `${challengeProgress.percent}%` }}
                  />
                </div>
                <span className="sq-home-boss-sub sq-tabular">
                  {formatMetricNumber(challengeProgress.reached)} /{" "}
                  {formatChallengePoints(challengeProgress.target)}
                </span>
                {challengeProgress.completed && (
                  <span className="sq-home-boss-status">
                    Objectif collectif atteint
                  </span>
                )}
                <button
                  type="button"
                  className="sq-button-secondary"
                  onClick={() => navigate(`/defis#raid-${challenge.id}`)}
                >
                  Voir le défi
                </button>
              </>
            ) : (
              <span className="sq-home-boss-sub">
                {raid === null
                  ? "Aucun défi collectif en cours"
                  : raid === "error"
                    ? "Défi collectif indisponible"
                    : "Chargement du défi collectif…"}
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
