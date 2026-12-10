import { Link, useLocation, useNavigate } from "react-router-dom";
import { TEAMS_TAB_PATH } from "../../services/teamsDto";
import { REWARDS_PATH } from "../../services/rewardPaths";
import { avatarFrame } from "../../services/avatarFrames";
import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useState,
} from "react";
import { IonModal, IonToolbar, IonTitle } from "@ionic/react";
import { pencilOutline } from "ionicons/icons";
import {
  cacheRemoteActivities,
  getLocalActivities,
  mergeActivities,
  WORKOUT_OUTBOX_CHANGED,
} from "../../services/workoutOutbox";
import {
  IonButton,
  IonContent,
  IonIcon,
  IonPage,
  useIonViewDidEnter,
} from "@ionic/react";
import {
  bicycleOutline,
  compassOutline,
  fitnessOutline,
  mailOutline,
  medalOutline,
  peopleOutline,
  phonePortraitOutline,
  refreshOutline,
  ribbonOutline,
  statsChartOutline,
  timeOutline,
  trophyOutline,
  walkOutline,
  watchOutline,
} from "ionicons/icons";
import { useAuth } from "../../auth/authContext";
import AbbreviatedText from "../../components/AbbreviatedText";
import TopBar from "../../components/TopBar";
import FeaturedAchievements from "../../components/FeaturedAchievements";
import ErrorBoundary from "../../components/ErrorBoundary";
import { historyOutline } from "../../components/customIcons";
import ProfileTabs, { ProfileTab } from "../../components/ProfileTabs";
import PlayerAvatar from "../../components/PlayerAvatar";
import ProfileBanner from "../../components/ProfileBanner";
import { useOwnBanner } from "./useOwnBanner";
import ActivityTrace from "../../components/ActivityTrace";
import {
  levelPointsText,
  levelProgress,
  nextLevelText,
  XP_PER_LEVEL,
} from "../../services/playerLevel";
import { formatProgressPoints } from "../../services/progressPoints";
import {
  periodRange,
  practicedSports,
  StatsPeriod,
  usesSpeed,
} from "../../services/activityStats";
import { panelId, tabId } from "../../components/profileTabIds";
import {
  ActivityDto,
  ActivitySummaryDto,
  apiClient,
  type FeaturedAchievement,
  PlayerProfileDto,
} from "../../services/apiClient";
import { importWatchWorkouts } from "../../services/watchSync";
import {
  formatPaceOrSpeed,
  sportLabel,
} from "../../services/friendActivityFormat";
import { practicedSportLabel } from "../../services/practicedSports";
import "../../components/ProfileHero.css";
import "./Profile.css";

const ProfileEditor = lazy(() => import("./ProfileEditor"));
const AchievementsPanel = lazy(() => import("./AchievementsPanel"));
const ProfileStatsPanel = lazy(() => import("./ProfileStatsPanel"));

type ProfileTabId = "stats" | "activities" | "achievements";

const PROFILE_TABS: ProfileTab<ProfileTabId>[] = [
  { id: "stats", label: "Statistiques", icon: statsChartOutline },
  { id: "activities", label: "Activités", icon: historyOutline },
  { id: "achievements", label: "Accomplissements", icon: trophyOutline },
];

const TABS_PREFIX = "profile";

/** Sortie affichée dans l'historique du profil. */
interface UserActivity {
  id: string;
  title: string;
  type: "run" | "walk" | "cycle" | "quest";
  date: string;
  distanceKm: number;
  durationMinutes: number;
  elevationMeters: number;
  xpEarned: number;
  badgeUnlocked?: string;
  /** Provenance de la sortie : « Téléphone », « Montre connectée » ou le nom de la montre. */
  source?: string;
  /** La sortie vient d'une montre (pour l'icône). */
  fromWatch?: boolean;
}

function getActivityIcon(type: UserActivity["type"]): string {
  switch (type) {
    case "quest":
      return compassOutline;
    case "run":
      return fitnessOutline;
    case "walk":
      return walkOutline;
    case "cycle":
      return bicycleOutline;
    default:
      return fitnessOutline;
  }
}

import { formatMetricNumber } from "../../services/formatMetricNumber";

function formatApiActivityToUserActivity(activity: ActivityDto): UserActivity {
  const typeMap: Record<ActivityDto["activityType"], UserActivity["type"]> = {
    walk: "walk",
    run: "run",
    trail: "run",
    bike: "cycle",
    mtb: "cycle",
    hike: "quest",
    swim: "run",
    "cross-country-ski": "run",
  };
  const titleMap: Record<ActivityDto["activityType"], string> = {
    walk: "Marche active",
    run: "Course d'endurance",
    trail: "Sortie trail",
    bike: "Sortie vélo",
    mtb: "Sortie VTT",
    hike: "Sortie randonnée",
    swim: "Natation",
    "cross-country-ski": "Ski de fond",
  };

  const distanceKm = Number((activity.distanceMeters / 1000).toFixed(2));
  const durationMinutes = Math.max(
    1,
    Math.round(activity.durationSeconds / 60),
  );
  const elevationMeters = Math.round(activity.elevationGainMeters || 0);
  // XP fixée par le serveur à l'enregistrement (barème au temps actif).
  const xpEarned = activity.xpEarned ?? 0;

  const dateObj = new Date(activity.startedAt);
  const dateStr = isNaN(dateObj.getTime())
    ? "Aujourd'hui"
    : dateObj.toLocaleDateString("fr-FR", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });

  return {
    id: activity.id,
    title: titleMap[activity.activityType] || "Sortie Velocity",
    type: typeMap[activity.activityType] || "run",
    date: dateStr,
    distanceKm,
    durationMinutes,
    elevationMeters,
    xpEarned,
    ...activitySource(activity),
  };
}

/** Provenance affichée à côté de la date : téléphone, nom de la montre, ou « Montre connectée ». */
function activitySource(
  activity: Pick<ActivityDto, "external">,
): Pick<UserActivity, "source" | "fromWatch"> {
  if (!activity.external) return { source: "Téléphone", fromWatch: false };
  return {
    source: activity.external.deviceName ?? "Montre connectée",
    fromWatch: true,
  };
}

/** Onglet demandé par l'état de navigation (écran Enregistrer), lu sans présumer de sa forme. */
function requestedProfileTab(state: unknown): unknown {
  return typeof state === "object" && state !== null && "profileTab" in state
    ? state.profileTab
    : undefined;
}

/** Plus récente en premier (l'API trie déjà ; on ne dépend pas de cet ordre). */
function newestFirst(activities: ActivityDto[]): ActivityDto[] {
  return [...activities].sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
  );
}

const Profile: React.FC = () => {
  const { player, refreshPlayer } = useAuth();
  const [apiActivities, setApiActivities] = useState<ActivityDto[] | null>(
    null,
  );
  const [apiPlayer, setApiPlayer] = useState<PlayerProfileDto | null>(null);
  const [friendsCount, setFriendsCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTabId>("stats");
  // Arrivée depuis l'enregistrement d'une sortie, ou retour de son détail : on ouvre
  // directement l'historique. La page reste montée sur les autres routes, et l'onglet
  // Amis utilise aussi « ?onglet=activites » : seule « /profil » applique la demande.
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (location.pathname !== "/profil") return;

    if (
      requestedProfileTab(location.state) === "activities" ||
      new URLSearchParams(location.search).get("onglet") === "activites"
    )
      setActiveTab("activities");
  }, [location.key, location.pathname, location.search, location.state]);
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>("week");
  const [periodActivities, setPeriodActivities] = useState<
    ActivitySummaryDto[]
  >([]);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [statsNow, setStatsNow] = useState(() => new Date());
  /** Incrémenté après chaque rechargement du profil (ex. import montre) pour relire les stats. */
  const [dataVersion, setDataVersion] = useState(0);

  const panelProps = (id: ProfileTabId) => ({
    role: "tabpanel",
    id: panelId(TABS_PREFIX, id),
    "aria-labelledby": tabId(TABS_PREFIX, id),
    tabIndex: 0,
    className: "sq-profile-tab-panel",
  });

  const playerId = player?.id;
  const [featured, setFeatured] = useState<{
    account: string;
    trophies: FeaturedAchievement[];
  }>();
  const [editingAccount, setEditingAccount] = useState<string>();
  const trophies =
    featured && featured.account === playerId ? featured.trophies : undefined;

  useEffect(() => {
    if (!playerId) return;
    const controller = new AbortController();
    const session = apiClient.authSessionVersion;
    const current = () =>
      !controller.signal.aborted && apiClient.authSessionVersion === session;
    void apiClient.getFeaturedAchievements(controller.signal).then(
      (items) => {
        if (current())
          setFeatured((previous) =>
            previous?.account === playerId
              ? previous
              : { account: playerId, trophies: items },
          );
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [playerId]);

  async function refreshEditedPlayer() {
    const session = apiClient.authSessionVersion;
    await refreshPlayer();
    if (session === apiClient.authSessionVersion) setApiPlayer(null);
  }
  const [localActivities, setLocalActivities] = useState<ActivityDto[]>([]);
  useEffect(() => {
    setLocalActivities([]);
    if (!playerId) return;
    let current = true;
    const loadLocal = (): void => {
      void getLocalActivities(playerId).then(
        (activities) => {
          if (current) setLocalActivities(activities);
        },
        () => undefined,
      );
    };
    loadLocal();
    window.addEventListener(WORKOUT_OUTBOX_CHANGED, loadLocal);
    return () => {
      current = false;
      window.removeEventListener(WORKOUT_OUTBOX_CHANGED, loadLocal);
    };
  }, [playerId]);

  const loadProfileData = useCallback(async () => {
    setIsLoading(true);
    try {
      // Les séances de la montre rejoignent l'historique avant qu'on le relise.
      // Une montre non liée ou une API injoignable ne doit pas empêcher l'affichage du profil.
      if (playerId) {
        await importWatchWorkouts(playerId).catch((syncErr: unknown) => {
          console.warn("Synchronisation de la montre impossible :", syncErr);
        });
      }
      const [playerData, activitiesData, friends] = await Promise.all([
        apiClient.getCurrentPlayer().catch(() => null),
        apiClient.getPlayerActivities().catch(() => null),
        apiClient.getFriends().catch(() => null),
      ]);
      if (friends) {
        setFriendsCount(friends.length);
      }
      if (playerData) {
        setApiPlayer(playerData);
      }
      if (activitiesData) {
        setApiActivities(activitiesData);
        if (playerId)
          void cacheRemoteActivities(playerId, activitiesData).catch(
            () => undefined,
          );
      }
    } catch (error) {
      console.warn("Impossible de synchroniser les données du profil :", error);
    } finally {
      setIsLoading(false);
      setDataVersion((version) => version + 1);
    }
  }, [playerId]);

  useEffect(() => {
    loadProfileData();
  }, [loadProfileData]);

  // Statistiques de la période choisie, recalculées à partir des vraies activités.
  useEffect(() => {
    if (dataVersion === 0) return; // attend le premier chargement (import montre compris)
    let cancelled = false;
    const now = new Date();
    const range = periodRange(statsPeriod, now);
    setStatsLoading(true);
    setStatsError(null);
    apiClient
      .getActivitySummaries(range.from, range.to)
      .then((summaries) => {
        if (cancelled) return;
        setPeriodActivities(summaries);
        setStatsNow(now);
      })
      .catch(() => {
        if (!cancelled) {
          setStatsError("Impossible de charger les statistiques.");
        }
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [statsPeriod, dataVersion]);

  useIonViewDidEnter(() => {
    loadProfileData();
  });

  // Chaque lien de l'historique est nommé par aria-label, qui remplace son contenu :
  // le gain en toutes lettres lui est associé en description, par un identifiant unique.
  const activityPointsIdPrefix = useId();

  // Tant que le compte n'est pas chargé, aucun nom, niveau ni XP n'est affiché :
  // pas de valeur inventée à la place d'un joueur réel.
  const accountPlayer = apiPlayer ?? player;
  const realActivities = mergeActivities(localActivities, apiActivities ?? []);
  const hasRealActivities = realActivities.length > 0;
  // Niveau et XP viennent du compte connecté (un nouveau compte est niveau 1, 0 XP).
  const progress = accountPlayer
    ? levelProgress(accountPlayer.experience)
    : null;

  const activitiesToDisplay = newestFirst(realActivities).map((activity) => ({
    ...formatApiActivityToUserActivity(activity),
    sport: activity.activityType,
    paceOrSpeed: formatPaceOrSpeed(
      activity.activityType,
      activity.distanceMeters,
      activity.durationSeconds,
    ),
    pendingSync: activity.pendingSync,
    syncRejection: activity.syncRejection,
    coordinates: activity.coordinates,
    // Gain affiché seulement pour une sortie enregistrée par le serveur.
    pointsId:
      activity.syncRejection || activity.pendingSync
        ? undefined
        : `${activityPointsIdPrefix}-${activity.id}`,
  }));

  const displayName = accountPlayer?.username ?? "";
  const countFormat = new Intl.NumberFormat("fr-FR");
  // Un cadre équipé remplace l'anneau vert, à la même place.
  const framed = avatarFrame(accountPlayer?.equippedFrame) !== null;
  const banner = useOwnBanner(accountPlayer?.id);
  const practicedSport = practicedSportLabel(accountPlayer?.practicedSport);

  return (
    <IonPage>
      <TopBar title="Profil" />

      <IonContent fullscreen className="sq-profile-page-content">
        <ErrorBoundary fallbackTitle="Erreur d'affichage du profil">
          <main className="sq-profile-container">
            {/* En-tête du profil */}
            <header
              className={`sq-card sq-profile-hero${banner ? " has-banner" : ""}`}
              aria-label="Fiche de profil"
            >
              {banner && <ProfileBanner banner={banner} className="is-hero" />}
              {/* En-tête centré : avatar, nom, compteurs, actions, puis les infos du compte. */}
              <div className="sq-profile-avatar-row">
                <div className="sq-profile-avatar-container">
                  <div
                    className={`sq-profile-avatar-ring${framed ? " is-framed" : ""}`}
                  >
                    <PlayerAvatar
                      username={displayName}
                      avatarUrl={accountPlayer?.avatarUrl}
                      frame={accountPlayer?.equippedFrame}
                      className="sq-profile-avatar"
                    />
                  </div>
                  {/* Repère visuel : le niveau est annoncé par le compteur « Niveau ». */}
                  {progress && (
                    <span
                      className="sq-profile-avatar-level-chip"
                      aria-hidden="true"
                    >
                      Niv. {progress.level}
                    </span>
                  )}
                </div>

                <div className="sq-profile-identity">
                  <h1 className="sq-profile-username">
                    {displayName ||
                      (isLoading
                        ? "Chargement du profil…"
                        : "Profil indisponible")}
                  </h1>

                  <ul className="sq-profile-counters">
                    <li>
                      <Link
                        to="/amis"
                        className="sq-profile-counter"
                        aria-label={`${countFormat.format(friendsCount)} ami${friendsCount > 1 ? "s" : ""}`}
                      >
                        <strong className="sq-tabular">
                          {countFormat.format(friendsCount)}
                        </strong>
                        <span>Ami{friendsCount > 1 ? "s" : ""}</span>
                      </Link>
                    </li>
                    <li className="sq-profile-counter">
                      <strong className="sq-tabular">
                        {countFormat.format(realActivities.length)}
                      </strong>
                      <span>Sortie{realActivities.length > 1 ? "s" : ""}</span>
                    </li>
                    {progress && (
                      <li className="sq-profile-counter">
                        <strong className="sq-tabular">{progress.level}</strong>
                        <span>Niveau</span>
                      </li>
                    )}
                  </ul>

                  {playerId && (
                    <div className="sq-profile-actions">
                      <button
                        type="button"
                        className="sq-profile-action is-primary"
                        onClick={() => setEditingAccount(playerId)}
                      >
                        <IonIcon icon={pencilOutline} aria-hidden="true" />
                        <span>Modifier le profil</span>
                      </button>
                      <Link to={REWARDS_PATH} className="sq-profile-action">
                        <IonIcon icon={ribbonOutline} aria-hidden="true" />
                        <span>Récompenses</span>
                      </Link>
                    </div>
                  )}

                  {/* Infos du compte, comme une bio : une ligne chacune, groupées. */}
                  <div className="sq-profile-meta">
                    {accountPlayer?.teamName && (
                      <Link
                        to={TEAMS_TAB_PATH}
                        className="sq-profile-meta-row sq-profile-meta-link"
                      >
                        <IonIcon icon={peopleOutline} aria-hidden="true" />
                        <span>Équipe : {accountPlayer.teamName}</span>
                      </Link>
                    )}

                    {practicedSport ? (
                      <span className="sq-profile-meta-row">
                        <IonIcon icon={medalOutline} aria-hidden="true" />
                        <span>Sport pratiqué : {practicedSport}</span>
                      </span>
                    ) : (
                      <IonButton
                        onClick={() => setEditingAccount(playerId)}
                        fill="clear"
                        size="small"
                        className="sq-profile-sport-add"
                      >
                        Indiquer mon sport pratiqué
                      </IonButton>
                    )}

                    {accountPlayer?.email && (
                      <span className="sq-profile-meta-row">
                        <IonIcon icon={mailOutline} aria-hidden="true" />
                        <span>{accountPlayer.email}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Jauge des points de progression, affichée une fois le compte chargé */}
              {progress && (
                <div className="sq-profile-xp-section">
                  <div className="sq-profile-xp-header">
                    <span className="sq-profile-xp-label">
                      Points de progression
                    </span>
                    <span className="sq-profile-xp-val sq-tabular">
                      <AbbreviatedText {...levelPointsText(progress)} />
                    </span>
                  </div>
                  <div className="sq-progress">
                    <div
                      className="sq-progress-bar sq-progress-green"
                      style={{ width: `${progress.percent}%` }}
                      role="progressbar"
                      aria-label="Progression vers le niveau suivant"
                      aria-valuenow={progress.xpInLevel}
                      aria-valuemin={0}
                      aria-valuemax={XP_PER_LEVEL}
                    />
                  </div>
                  <div className="sq-profile-xp-sub">
                    <span>{progress.percent}% complété</span>
                    <span>
                      <AbbreviatedText {...nextLevelText(progress)} />
                    </span>
                  </div>
                </div>
              )}
              <FeaturedAchievements trophies={trophies} />
            </header>
            {playerId && editingAccount === playerId && (
              <IonModal
                isOpen
                aria-labelledby="edit-profile-title"
                onDidDismiss={() => setEditingAccount(undefined)}
              >
                <IonToolbar>
                  <IonTitle id="edit-profile-title">
                    Modifier le profil
                  </IonTitle>
                  <IonButton
                    slot="end"
                    fill="clear"
                    onClick={() => setEditingAccount(undefined)}
                  >
                    Fermer
                  </IonButton>
                </IonToolbar>
                <IonContent className="ion-padding">
                  <Suspense fallback={<p role="status">Chargement…</p>}>
                    <ProfileEditor
                      player={accountPlayer}
                      onChanged={refreshEditedPlayer}
                      onSaved={(items) =>
                        setFeatured({ account: playerId, trophies: items })
                      }
                    />
                  </Suspense>
                </IonContent>
              </IonModal>
            )}

            <ProfileTabs
              tabs={PROFILE_TABS}
              activeTab={activeTab}
              onChange={(tab) => {
                setActiveTab(tab);
                if (location.pathname === "/profil") {
                  navigate(
                    tab === "activities"
                      ? "/profil?onglet=activites"
                      : "/profil",
                    { replace: true },
                  );
                }
              }}
              idPrefix={TABS_PREFIX}
              label="Sections du profil"
            />

            {/* Toujours les vraies statistiques du compte (zéros s'il n'a pas encore de sortie) */}
            {activeTab === "stats" && (
              <div {...panelProps("stats")}>
                <Suspense
                  fallback={<p role="status">Chargement des statistiques…</p>}
                >
                  <ProfileStatsPanel
                    period={statsPeriod}
                    onPeriodChange={setStatsPeriod}
                    activities={periodActivities}
                    loading={statsLoading}
                    error={statsError}
                    now={statsNow}
                    sports={practicedSports(apiActivities ?? [])}
                  />
                </Suspense>
              </div>
            )}

            {activeTab === "achievements" && (
              <div {...panelProps("achievements")}>
                <Suspense
                  fallback={
                    <p role="status">Chargement des accomplissements…</p>
                  }
                >
                  <AchievementsPanel
                    key={playerId}
                    account={playerId}
                    refresh={dataVersion}
                    onReward={() => {
                      const session = apiClient.authSessionVersion;
                      void apiClient.getCurrentPlayer().then(
                        (updated) => {
                          if (
                            session === apiClient.authSessionVersion &&
                            updated.id === playerId
                          )
                            setApiPlayer(updated);
                        },
                        () => undefined,
                      );
                    }}
                  />
                </Suspense>
              </div>
            )}

            {activeTab === "activities" && (
              <div {...panelProps("activities")}>
                {/* Historique des sorties */}
                <section
                  className="sq-profile-section"
                  aria-label="Historique des sorties"
                >
                  <div className="sq-profile-section-header">
                    <div>
                      <h2 className="sq-section-title">
                        Historique des sorties
                      </h2>
                      <p className="sq-profile-section-sub">
                        Vos dernières sorties
                      </p>
                    </div>

                    <div className="sq-profile-header-actions">
                      {hasRealActivities && (
                        <span className="sq-profile-sync-badge">
                          <span>
                            ● {activitiesToDisplay.length} réelle
                            {activitiesToDisplay.length > 1 ? "s" : ""}
                          </span>
                        </span>
                      )}
                      <button
                        type="button"
                        className="sq-profile-refresh-btn"
                        onClick={() => loadProfileData()}
                        title="Rafraîchir les activités"
                        aria-label="Rafraîchir"
                      >
                        <IonIcon
                          icon={refreshOutline}
                          className={isLoading ? "sq-spin" : ""}
                        />
                      </button>
                    </div>
                  </div>

                  {!hasRealActivities && !isLoading && (
                    <p className="sq-stats-message">
                      Aucune sortie enregistrée pour l'instant.
                    </p>
                  )}

                  {isLoading && !hasRealActivities && (
                    <div className="sq-history-skeleton" aria-busy="true">
                      <span role="status" className="sq-visually-hidden">
                        Chargement des sorties
                      </span>
                      {[0, 1, 2].map((index) => (
                        <div
                          key={index}
                          className="sq-skeleton sq-skeleton-card"
                          aria-hidden="true"
                        />
                      ))}
                    </div>
                  )}
                  <div className="sq-profile-activities-list">
                    {activitiesToDisplay.map((activity) => (
                      <article key={activity.id}>
                        <Link
                          className="sq-card sq-profile-activity-card"
                          to={`/activites/${encodeURIComponent(activity.id)}`}
                          aria-label={`Ouvrir le détail de la sortie « ${activity.title} » du ${activity.date}`}
                          aria-describedby={activity.pointsId}
                        >
                          <div className="sq-activity-card-header">
                            <div className="sq-activity-type-icon">
                              <IonIcon icon={getActivityIcon(activity.type)} />
                            </div>
                            <div className="sq-activity-identity">
                              <div className="sq-activity-title-row">
                                <h3 className="sq-activity-title">
                                  {activity.title}
                                </h3>
                                {activity.syncRejection ? (
                                  <span className="sq-activity-source">
                                    Synchronisation refusée
                                  </span>
                                ) : activity.pendingSync ? (
                                  <span className="sq-activity-source">
                                    En attente de synchronisation
                                  </span>
                                ) : (
                                  <span
                                    className="sq-activity-xp sq-tabular"
                                    id={activity.pointsId}
                                  >
                                    <AbbreviatedText
                                      short={formatProgressPoints(
                                        activity.xpEarned,
                                        { form: "short", signed: true },
                                      )}
                                      long={formatProgressPoints(
                                        activity.xpEarned,
                                        { signed: true },
                                      )}
                                    />
                                  </span>
                                )}
                              </div>
                              <div className="sq-activity-sub">
                                <span>{sportLabel(activity.sport)}</span>
                                <span>•</span>
                                <span className="sq-activity-date">
                                  <IonIcon icon={timeOutline} />
                                  <span>{activity.date}</span>
                                </span>
                                {activity.source && (
                                  <>
                                    <span aria-hidden="true">•</span>
                                    <span
                                      className="sq-activity-source"
                                      aria-label={`Enregistrée via ${activity.source}`}
                                    >
                                      <IonIcon
                                        icon={
                                          activity.fromWatch
                                            ? watchOutline
                                            : phonePortraitOutline
                                        }
                                        aria-hidden="true"
                                      />
                                      <span>{activity.source}</span>
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Tracé réel (absent pour une séance de montre ou une course pas encore synchronisée) */}
                          <ActivityTrace
                            coordinates={activity.coordinates ?? []}
                            label={`Tracé de la sortie « ${activity.title} » du ${activity.date}`}
                          />

                          {activity.syncRejection && (
                            <p className="sq-activity-source">
                              {activity.syncRejection}
                            </p>
                          )}
                          <div className="sq-activity-metrics-row">
                            <div className="sq-activity-metric">
                              <span className="sq-activity-metric-label">
                                Distance
                              </span>
                              <span className="sq-activity-metric-value sq-tabular">
                                {formatMetricNumber(activity.distanceKm)} km
                              </span>
                            </div>
                            <div className="sq-activity-metric">
                              <span className="sq-activity-metric-label">
                                Durée
                              </span>
                              <span className="sq-activity-metric-value sq-tabular">
                                {activity.durationMinutes} min
                              </span>
                            </div>
                            <div className="sq-activity-metric">
                              <span className="sq-activity-metric-label">
                                {usesSpeed(activity.sport)
                                  ? "Vitesse"
                                  : "Allure"}
                              </span>
                              <span className="sq-activity-metric-value sq-tabular">
                                {activity.paceOrSpeed}
                              </span>
                            </div>
                            <div className="sq-activity-metric">
                              <span className="sq-activity-metric-label">
                                D+
                              </span>
                              <span className="sq-activity-metric-value sq-tabular">
                                +{activity.elevationMeters} m
                              </span>
                            </div>
                          </div>

                          {activity.badgeUnlocked && (
                            <div className="sq-activity-badge-pill">
                              <IonIcon icon={ribbonOutline} />
                              <span>
                                Badge débloqué : {activity.badgeUnlocked}
                              </span>
                            </div>
                          )}

                          <span className="sq-activity-detail-link">
                            Voir le détail
                          </span>
                        </Link>
                      </article>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </main>
        </ErrorBoundary>
      </IonContent>
    </IonPage>
  );
};

export default Profile;
