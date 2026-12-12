import { Navigate, Route, useLocation } from "react-router-dom";
import {
  IonApp,
  IonIcon,
  IonLabel,
  IonPage,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  setupIonicReact,
} from "@ionic/react";
import { IonReactRouter } from "@ionic/react-router";
import {
  flag,
  flagOutline,
  home,
  homeOutline,
  map,
  mapOutline,
  people,
  peopleOutline,
  radioButtonOn,
  radioButtonOnOutline,
} from "ionicons/icons";
import { Auth0Provider } from "@auth0/auth0-react";
import Home from "./features/home/Home";
import { lazy, Suspense, useEffect, useState } from "react";
import { apiClient, DAILY_QUEST_COMPLETED_EVENT } from "./services/apiClient";
import {
  recoverQuestProofs,
  syncWorkoutOutbox,
  syncRaidOutbox,
  WORKOUT_OUTBOX_CHANGED,
} from "./services/workoutOutbox";
const loadMap = () => import("./features/map/Map");
const loadDefis = () => import("./features/challenges/Defis");
const loadActivityDetail = () => import("./features/activity/ActivityDetail");
const loadSettings = () => import("./features/settings/Settings");
const loadPrivacyRequests = () => import("./features/settings/PrivacyRequests");
const loadRewards = () => import("./features/settings/Rewards");
const MapPage = lazy(loadMap);
const Defis = lazy(loadDefis);
import Parcours from "./features/routes/Parcours";
import ParcoursDetail from "./features/routes/ParcoursDetail";
import TeamProfile from "./features/teams/TeamProfile";
const ActivityDetail = lazy(loadActivityDetail);
import Profile from "./features/profile/Profile";
import Notifications from "./features/notifications/Notifications";
import FriendSearch from "./features/friends/FriendSearch";
import FriendProfile from "./features/friends/FriendProfile";
const loadMessages = () => import("./features/friends/Messages");
const Messages = lazy(loadMessages);
// Messagerie et écrans de groupe à part : le morceau principal (legacy) reste sous son budget.
const loadGroupChatCreate = () =>
  import("./features/friends/groupChats/GroupChatCreate");
const loadGroupChatThread = () =>
  import("./features/friends/groupChats/GroupChatThread");
const loadGroupChatInfo = () =>
  import("./features/friends/groupChats/GroupChatInfo");
const GroupChatCreate = lazy(loadGroupChatCreate);
const GroupChatThread = lazy(loadGroupChatThread);
const GroupChatInfo = lazy(loadGroupChatInfo);
import {
  GROUP_CHAT_INFO_ROUTE,
  GROUP_CHAT_ROUTE,
  NEW_GROUP_CHAT_ROUTE,
} from "./features/friends/groupChats/groupChatPaths";
const Settings = lazy(loadSettings);
const PrivacyRequests = lazy(loadPrivacyRequests);
const Rewards = lazy(loadRewards);
import { PRIVACY_PATH, PRIVACY_RETURN_KEY } from "./services/privacyRequests";
import { REWARDS_PATH } from "./services/rewardPaths";
import SportSelection from "./features/recording/SportSelection";
import AuthPage from "./features/auth/AuthPage";
import { isPasswordResetPage } from "./features/auth/passwordResetLink";
import AuthProvider from "./auth/AuthProvider";
import { useAuth } from "./auth/authContext";

import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "@ionic/react/css/structure.css";
import "@ionic/react/css/typography.css";
import "@ionic/react/css/padding.css";
import "@ionic/react/css/text-alignment.css";
import "@ionic/react/css/text-transformation.css";
import "@ionic/react/css/flex-utils.css";
import "@ionic/react/css/display.css";
import "@ionic/react/css/palettes/dark.system.css";

import PasskeyOffer from "./components/PasskeyOffer";
import "./theme/variables.css";
import "./theme/design-system.css";
import "./theme/navigation.css";
import "./theme/ux.css";
import PageSkeleton from "./components/PageSkeleton";
import ToastHost from "./components/ToastHost";
import { useToasts } from "./hooks/useToasts";
import {
  NEW_WORKOUT_PATH,
  recordEntryPath,
  useWorkoutInProgress,
} from "./hooks/useWorkoutInProgress";
import { useThemeMode } from "./hooks/useThemeMode";
import { useDeviceRewardsCheck } from "./hooks/useDeviceRewardsCheck";
import { installElasticScroll } from "./services/elasticScroll";
import type { RaidReceipt } from "./data/liveRaid";
import { RAID_RECEIPT } from "./services/workoutOutbox";
import { useNotificationPolling } from "./data/notificationReadState";
import MessageEventsProvider from "./data/MessageEventsProvider";
import MessageUnreadProvider from "./data/MessageUnreadProvider";
import MessageArrivalNotice from "./components/MessageArrivalNotice";
import AmisTabButton from "./components/AmisTabButton";
import AndroidPushBridge from "./components/AndroidPushBridge";
import LocationNotice from "./components/LocationNotice";
import { formatChallengePoints } from "./services/collectiveChallenge";
import { fonduePages } from "./navigation/fonduePages";

setupIonicReact({ navAnimation: fonduePages });

// Pages "poussées" où la barre d'onglets est masquée
const ROUTES_WITHOUT_TAB_BAR = ["/notifications", "/parametres", "/messages"];

/**
 * Points confirmés après la fin du défi collectif : ils comptent dans la contribution
 * du joueur. Accord au singulier pour 1 point (0 point ne produit pas de message).
 */
function lateContributionMessage(points: number): string {
  const added =
    points > 1 ? "confirmés ont été ajoutés" : "confirmé a été ajouté";

  return `Le défi collectif est terminé. ${formatChallengePoints(points)} ${added} à ta contribution.`;
}

const AppTabs: React.FC = () => {
  const { pathname } = useLocation();

  // Nouvelles notifications (ex. « X a commencé à te suivre ») : pastille de la cloche.
  useNotificationPolling();
  const { player } = useAuth();
  const { showToast } = useToasts();
  useEffect(() => {
    const notify = (event: Event) => {
      const { contributions, expiredContribution } = (
        event as CustomEvent<RaidReceipt>
      ).detail;
      if (expiredContribution)
        showToast({
          message:
            "Le délai de synchronisation est dépassé pour cette contribution au défi collectif.",
          tone: "error",
        });
      const late = contributions
        .filter((item) => item.raidAlreadyEnded)
        .reduce((sum, item) => sum + item.confirmedDamage, 0);
      if (late)
        showToast({
          message: lateContributionMessage(late),
          tone: "success",
        });
    };
    window.addEventListener(RAID_RECEIPT, notify);
    return () => window.removeEventListener(RAID_RECEIPT, notify);
  }, [showToast]);
  const [questPending, setQuestPending] = useState(false);
  const playerId = player?.id;
  useEffect(() => {
    if (!playerId) return;
    let current = true;
    const version = apiClient.authSessionVersion;
    const isCurrent = (): boolean =>
      current && version === apiClient.authSessionVersion;
    const sync = (): void => {
      if (isCurrent())
        void syncWorkoutOutbox(playerId, isCurrent).catch(() => undefined);
    };
    const recoverAndSync = (includeActive: boolean): void => {
      void recoverQuestProofs(playerId, includeActive).then(sync, sync);
    };
    const retry = (): void => recoverAndSync(false);
    recoverAndSync(true);
    const timer = window.setInterval(retry, 30_000);
    const syncRaids = () => {
      if (isCurrent())
        void syncRaidOutbox(playerId, isCurrent).catch(() => undefined);
    };
    syncRaids();
    const raidTimer = window.setInterval(syncRaids, 5000);
    window.addEventListener("online", syncRaids);
    document.addEventListener("visibilitychange", syncRaids);
    window.addEventListener("online", retry);
    window.addEventListener(WORKOUT_OUTBOX_CHANGED, sync);
    document.addEventListener("visibilitychange", retry);
    return () => {
      current = false;
      window.clearInterval(timer);
      window.clearInterval(raidTimer);
      window.removeEventListener("online", syncRaids);
      document.removeEventListener("visibilitychange", syncRaids);
      window.removeEventListener("online", retry);
      window.removeEventListener(WORKOUT_OUTBOX_CHANGED, sync);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [playerId]);
  useEffect(() => {
    if (!playerId) {
      setQuestPending(false);
      return;
    }
    let current = true;
    const onCompletion = (event: Event): void => {
      const day = (event as CustomEvent<{ day?: string }>).detail?.day;
      if (day && day !== new Date().toISOString().slice(0, 10)) return;
      current = false;
      setQuestPending(false);
    };
    void apiClient.getDailyQuest().then(
      (quest) => {
        if (current) setQuestPending(quest?.status !== "completed");
      },
      () => undefined,
    );
    window.addEventListener(DAILY_QUEST_COMPLETED_EVENT, onCompletion);
    return () => {
      current = false;
      window.removeEventListener(DAILY_QUEST_COMPLETED_EVENT, onCompletion);
    };
  }, [pathname, playerId]);
  useEffect(() => {
    if (!playerId || pathname !== "/accueil") return;
    const warmTabs = () => {
      void loadDefis().catch(() => undefined);
      // Pages « poussées » : leur morceau est prêt avant le tap, sans squelette à l'ouverture
      void loadSettings().catch(() => undefined);
      void loadPrivacyRequests().catch(() => undefined);
      void loadRewards().catch(() => undefined);
      void loadActivityDetail().catch(() => undefined);
      void loadMessages().catch(() => undefined);
      void loadGroupChatCreate().catch(() => undefined);
      void loadGroupChatThread().catch(() => undefined);
      void loadGroupChatInfo().catch(() => undefined);
      void loadMap()
        .then(() => import("mapbox-gl"))
        .then(({ default: mapbox }) => mapbox.prewarm())
        .catch(() => undefined);
    };
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(warmTabs, 500);
      return () => window.clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(warmTabs, { timeout: 1000 });
    return () => window.cancelIdleCallback(idle);
  }, [pathname, playerId]);
  const hideTabBar =
    ROUTES_WITHOUT_TAB_BAR.includes(pathname) ||
    pathname.startsWith("/parametres/") ||
    pathname.startsWith("/amis/") ||
    pathname.startsWith("/activites/") ||
    pathname.startsWith("/equipes/") ||
    pathname.startsWith("/messages/");

  const isActive = (path: string) => pathname === path;
  // « Enregistrer » : choix du sport, ou retour à la sortie déjà en cours.
  const workoutInProgress = useWorkoutInProgress();
  const recordingTabActive =
    pathname === "/enregistrer" || pathname === NEW_WORKOUT_PATH;

  return (
    <IonTabs>
      <IonRouterOutlet>
        <Route path="/" element={<Navigate to="/accueil" replace />} />
        <Route path="/accueil" element={<Home />} />
        <Route path="/parcours" element={<Parcours />} />
        <Route path="/parcours/:routeId" element={<ParcoursDetail />} />
        <Route path="/equipes/:teamId" element={<TeamProfile />} />
        <Route
          path="/enregistrer"
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement de la carte" />
                }
              >
                <MapPage />
              </Suspense>
            </IonPage>
          }
        />
        <Route path={NEW_WORKOUT_PATH} element={<SportSelection />} />
        <Route
          path="/defis"
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement des défis" />
                }
              >
                <Defis />
              </Suspense>
            </IonPage>
          }
        />
        <Route path="/amis" element={<FriendSearch />} />
        <Route path="/amis/:playerId" element={<FriendProfile />} />
        <Route
          path="/amis/:playerId/messages"
          element={<FriendProfile conversation />}
        />
        <Route
          path="/amis/:playerId/activites/:activityId"
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement de la sortie" />
                }
              >
                <ActivityDetail />
              </Suspense>
            </IonPage>
          }
        />
        <Route path="/profil" element={<Profile />} />
        <Route
          path={REWARDS_PATH}
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement des récompenses" />
                }
              >
                <Rewards />
              </Suspense>
            </IonPage>
          }
        />
        <Route
          path="/activites/:activityId"
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement de la sortie" />
                }
              >
                <ActivityDetail />
              </Suspense>
            </IonPage>
          }
        />

        <Route path="/notifications" element={<Notifications />} />
        <Route
          path="/messages"
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement des messages" />
                }
              >
                <Messages />
              </Suspense>
            </IonPage>
          }
        />
        {/* La création avant le motif : « nouveau » n'est pas un identifiant de groupe. */}
        <Route
          path={NEW_GROUP_CHAT_ROUTE}
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement du message" />
                }
              >
                <GroupChatCreate />
              </Suspense>
            </IonPage>
          }
        />
        <Route
          path={GROUP_CHAT_ROUTE}
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement du groupe" />
                }
              >
                <GroupChatThread />
              </Suspense>
            </IonPage>
          }
        />
        <Route
          path={GROUP_CHAT_INFO_ROUTE}
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement du groupe" />
                }
              >
                <GroupChatInfo />
              </Suspense>
            </IonPage>
          }
        />
        <Route
          path={PRIVACY_PATH}
          element={
            <IonPage>
              <Suspense
                fallback={
                  <PageSkeleton insidePage label="Chargement de tes demandes" />
                }
              >
                <PrivacyRequests />
              </Suspense>
            </IonPage>
          }
        />
        {["/parametres", "/parametres/:section"].map((path) => (
          <Route
            key={path}
            path={path}
            element={
              <IonPage>
                <Suspense
                  fallback={
                    <PageSkeleton
                      insidePage
                      label="Chargement des paramètres"
                    />
                  }
                >
                  <Settings />
                </Suspense>
              </IonPage>
            }
          />
        ))}
        {/* Déjà connecté : les anciennes URLs de connexion ramènent à l'accueil */}
        <Route path="/login" element={<Navigate to="/accueil" replace />} />
        <Route path="/connexion" element={<Navigate to="/accueil" replace />} />
        <Route path="/callback" element={<Navigate to="/accueil" replace />} />

        {/* Anciennes URLs de la carte */}
        <Route path="/map" element={<Navigate to="/enregistrer" replace />} />
        <Route path="/Map" element={<Navigate to="/enregistrer" replace />} />
      </IonRouterOutlet>

      {/* Pas « tab-bar-hidden » : ion-tab-bar gère lui-même cette classe pendant la saisie et la
          retire à la fermeture du clavier, ce qui réaffichait la barre sous une conversation. */}
      <IonTabBar
        slot="bottom"
        className={hideTabBar ? "sq-tab-bar-hidden" : ""}
      >
        <IonTabButton tab="accueil" href="/accueil">
          <IonIcon icon={isActive("/accueil") ? home : homeOutline} />
          <IonLabel>Accueil</IonLabel>
        </IonTabButton>

        <IonTabButton tab="parcours" href="/parcours">
          <IonIcon icon={isActive("/parcours") ? map : mapOutline} />
          <IonLabel>Parcours</IonLabel>
        </IonTabButton>

        <IonTabButton
          tab="enregistrer"
          href={recordEntryPath(workoutInProgress)}
        >
          <IonIcon
            icon={recordingTabActive ? radioButtonOn : radioButtonOnOutline}
          />
          <IonLabel>Enregistrer</IonLabel>
        </IonTabButton>

        <IonTabButton tab="defis" href="/defis">
          <IonIcon icon={isActive("/defis") ? flag : flagOutline} />
          <IonLabel>
            Défis
            {questPending && (
              <span
                className="sq-tab-quest-dot"
                role="img"
                aria-label="Défi du jour à réaliser"
              />
            )}
          </IonLabel>
        </IonTabButton>

        <AmisTabButton tab="amis" href="/amis">
          <IonIcon icon={isActive("/amis") ? people : peopleOutline} />
          <IonLabel>Amis</IonLabel>
        </AmisTabButton>
      </IonTabBar>
    </IonTabs>
  );
};

const auth0Domain =
  import.meta.env.VITE_AUTH0_DOMAIN || "dev-stridequest.us.auth0.com";
const auth0ClientId =
  import.meta.env.VITE_AUTH0_CLIENT_ID || "stride-quest-client-id";
const auth0Audience = import.meta.env.VITE_AUTH0_AUDIENCE;

const redirectUri =
  typeof window !== "undefined"
    ? window.location.origin
    : "http://localhost:5173";

/**
 * Après une connexion ou une inscription, l'appli s'ouvre sur l'Accueil quelle que
 * soit la page affichée avant (ex. /parametres après une déconnexion).
 * L'URL est changée avant que le routeur ne soit monté, qui démarre donc sur /accueil.
 */
function goToHome(): void {
  let destination =
    window.location.pathname === PRIVACY_PATH
      ? `${PRIVACY_PATH}${window.location.search}${window.location.hash}`
      : "/accueil";
  try {
    const saved = window.sessionStorage.getItem(PRIVACY_RETURN_KEY);
    window.sessionStorage.removeItem(PRIVACY_RETURN_KEY);
    if (
      saved &&
      /^\/mes-donnees(?:\?demande=suppression)?(?:#confirmation=[A-Za-z0-9_-]{43})?$/.test(
        saved,
      )
    ) {
      destination = saved;
    }
  } catch {
    // La connexion continue si le navigateur interdit le stockage de session.
  }
  window.history.replaceState(null, "", destination);
}

/** Connexion obligatoire : l'appli n'est affichée qu'à un joueur connecté. */
export const AuthGate: React.FC = () => {
  useThemeMode();
  const { status, player } = useAuth();
  useDeviceRewardsCheck(player?.id);
  // Le lien « Mot de passe oublié » s'ouvre aussi dans un navigateur déjà connecté.
  const [passwordResetPage, setPasswordResetPage] =
    useState(isPasswordResetPage);
  useEffect(() => {
    if (status === "anonymous") setPasswordResetPage(false);
  }, [status]);

  useEffect(() => {
    if (status !== "anonymous" || window.location.pathname !== PRIVACY_PATH)
      return;
    try {
      const { search, hash } = window.location;
      window.sessionStorage.setItem(
        PRIVACY_RETURN_KEY,
        `${PRIVACY_PATH}${search}${hash}`,
      );
    } catch {
      // La connexion directe conserve déjà l’URL, même sans ce stockage.
    }
  }, [status]);

  if (status === "loading") {
    return <PageSkeleton label="Restauration de ta session" />;
  }
  if (status === "anonymous" || passwordResetPage) {
    return (
      <AuthPage onLeavePasswordReset={() => setPasswordResetPage(false)} />
    );
  }

  return (
    <ToastHost>
      <IonReactRouter
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        {/* Le flux temps réel de la messagerie alimente la pastille, la boîte et les conversations. */}
        <MessageEventsProvider key={player?.id} enabled={Boolean(player)}>
          <MessageUnreadProvider key={player?.id}>
            {player && <AndroidPushBridge playerId={player.id} />}
            <MessageArrivalNotice />
            <PasskeyOffer key={player?.id} />
            <LocationNotice />
            <AppTabs />
          </MessageUnreadProvider>
        </MessageEventsProvider>
      </IonReactRouter>
    </ToastHost>
  );
};

const App: React.FC = () => {
  // Étirement élastique des pages, au-delà de leur premier et dernier élément.
  useEffect(() => installElasticScroll(), []);
  return (
    // Auth0 ne sert qu'au bouton « Continuer avec Google » ; les comptes sont gérés par l'API.
    <Auth0Provider
      domain={auth0Domain}
      clientId={auth0ClientId}
      authorizationParams={{
        redirect_uri: redirectUri,
        ...(auth0Audience ? { audience: auth0Audience } : {}),
      }}
    >
      <AuthProvider onSignIn={goToHome}>
        <IonApp>
          <AuthGate />
        </IonApp>
      </AuthProvider>
    </Auth0Provider>
  );
};

export default App;
