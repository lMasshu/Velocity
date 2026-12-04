import {
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useParams } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import ActivityDetailAthlete from "../components/ActivityDetailAthlete";
import ActivityDetailReport from "../components/ActivityDetailReport";
import ActivityDetailSkeleton from "../components/ActivityDetailSkeleton";
import ActivityExportMenu from "../components/ActivityExportMenu";
import FriendsBackButton from "../components/FriendsBackButton";
import PrivacyRadiusControl from "../components/PrivacyRadiusControl";
import { usePrivacyRadius } from "../hooks/usePrivacyRadius";
import type { ActivityDetailData } from "../services/activityDetail";
import {
  friendOutingFacts,
  friendTraceDisplay,
  friendTracePortions,
  ownerOutingFacts,
  ownerRawSeries,
  ownerTraceDisplay,
  ownerTracePortions,
  unsharedTraceDisplay,
} from "../services/activityDetailModel";
import {
  DEFAULT_PRIVACY_RADIUS_METERS,
  maskSeries,
  roundSeries,
  traceEnds,
  type ActivitySeries,
} from "../services/activitySeries";
import {
  apiClient,
  ApiError,
  type FriendActivityDetailDto,
} from "../services/apiClient";
import {
  getLocalActivity,
  WORKOUT_OUTBOX_CHANGED,
} from "../services/workoutOutbox";
import "./ActivityDetail.css";

const SUMMARY_NOTICE =
  "Résumé enregistré sur cet appareil. Le détail complet s'affichera quand la connexion reviendra.";
const SYNC_REQUIRED = "Disponible une fois la sortie synchronisée.";

/** Série vide du résumé hors ligne : il n'a ni tracé, ni graphiques, ni passages. */
const NO_SERIES: ActivitySeries = [];

// ---------------------------------------------------------------------------
// États communs
// ---------------------------------------------------------------------------

function DetailHeader({
  back,
  actions,
}: {
  back: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <IonHeader className="top-bar" translucent>
      <IonToolbar>
        <IonButtons slot="start">{back}</IonButtons>
        <IonTitle>Détail de la sortie</IonTitle>
        <IonButtons slot="end">{actions}</IonButtons>
      </IonToolbar>
    </IonHeader>
  );
}

/**
 * Relance le chargement. Pendant un nouvel essai, le bouton reste actif (il garde le
 * focus) et l'annonce : un second clic relance simplement la requête.
 */
function RetryButton({
  onRetry,
  busy = false,
}: {
  onRetry: () => void;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      className="sq-button-secondary sq-activity-detail-retry"
      aria-busy={busy ? true : undefined}
      onClick={onRetry}
    >
      {busy ? "Nouvel essai…" : "Réessayer"}
    </button>
  );
}

function MissingActivity() {
  return (
    <div className="sq-activity-detail-state">
      <h1>Sortie introuvable</h1>
      <p>
        Elle a peut-être été supprimée, ou elle n'est pas visible depuis ce
        compte.
      </p>
    </div>
  );
}

/** Les deux vues relancent aussi le chargement d'elles-mêmes au retour du réseau. */
function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="sq-activity-detail-state">
      <p role="alert" className="sq-activity-detail-state-title">
        Impossible de charger cette sortie.
      </p>
      <p>
        La connexion a peut-être été coupée : la page se rechargera au retour du
        réseau.
      </p>
      <RetryButton onRetry={onRetry} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sortie du joueur connecté
// ---------------------------------------------------------------------------

function OwnerNotices({
  activity,
  summaryOnly,
  retrying,
  onRetry,
}: {
  activity: ActivityDetailData;
  summaryOnly: boolean;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <>
      {activity.syncRejection ? (
        <p
          role="status"
          className="sq-activity-detail-notice sq-activity-detail-notice--refused"
        >
          Synchronisation refusée. {activity.syncRejection}
        </p>
      ) : (
        activity.pendingSync && (
          <p role="status" className="sq-activity-detail-notice">
            En attente de synchronisation
          </p>
        )
      )}
      {summaryOnly && (
        <div className="sq-activity-detail-notice sq-activity-detail-notice--action">
          <p role="status">{SUMMARY_NOTICE}</p>
          <RetryButton onRetry={onRetry} busy={retrying} />
        </div>
      )}
    </>
  );
}

/**
 * Détail du propriétaire : toute la carte, la partie masquée pour ses amis en
 * pointillés, et le réglage du rayon, actif une fois la sortie synchronisée. Une sortie
 * refusée n'est jamais partagée : ni pointillés ni réglage.
 */
function OwnerReport({
  activity,
  summaryOnly,
  retrying,
  onRetry,
}: {
  activity: ActivityDetailData;
  /** Résumé gardé sur l'appareil, affiché quand le serveur ne répond pas. */
  summaryOnly: boolean;
  /** Nouvel essai en cours depuis le résumé. */
  retrying: boolean;
  onRetry: () => void;
}) {
  const facts = useMemo(() => ownerOutingFacts(activity), [activity]);
  const rawSeries = useMemo(
    () => (summaryOnly ? NO_SERIES : ownerRawSeries(activity)),
    [activity, summaryOnly],
  );
  // Arrondie comme celle que l'API envoie aux amis : tous lisent les mêmes chiffres.
  const series = useMemo(() => roundSeries(rawSeries), [rawSeries]);

  const privacy = usePrivacyRadius(
    activity.id,
    activity.privacyRadiusMeters ?? DEFAULT_PRIVACY_RADIUS_METERS,
  );
  const ends = useMemo(
    () => traceEnds(activity.coordinates),
    [activity.coordinates],
  );
  // Une sortie refusée n'est jamais renvoyée : ses amis ne la verront pas.
  const shared = !activity.syncRejection;
  const trace = useMemo(() => {
    if (summaryOnly) return null;
    if (!shared) return unsharedTraceDisplay(rawSeries);

    const masked = maskSeries(rawSeries, ends, privacy.value);
    return ownerTraceDisplay(
      ownerTracePortions(rawSeries, masked),
      privacy.value,
    );
  }, [summaryOnly, shared, rawSeries, ends, privacy.value]);

  return (
    <ActivityDetailReport
      facts={facts}
      series={series}
      trace={trace}
      notices={
        <OwnerNotices
          activity={activity}
          summaryOnly={summaryOnly}
          retrying={retrying}
          onRetry={onRetry}
        />
      }
    >
      {shared && trace?.kind === "map" && (
        <PrivacyRadiusControl
          value={privacy.value}
          status={privacy.status}
          onSelect={privacy.select}
          disabledReason={activity.pendingSync ? SYNC_REQUIRED : undefined}
        />
      )}
    </ActivityDetailReport>
  );
}

type OwnerView =
  | { status: "loading" | "missing" | "error" }
  | {
      status: "ready";
      activity: ActivityDetailData;
      summaryOnly: boolean;
      /** Nouvel essai lancé depuis le résumé, qui reste affiché jusqu'à la réponse. */
      retrying?: boolean;
    };

function OwnerActivityContent({
  activityId,
  playerId,
  onExportable,
}: {
  activityId: string;
  playerId: string;
  /** Identifiant exportable (GPX, Strava), ou undefined tant qu'il ne l'est pas. */
  onExportable: (activityId: string | undefined) => void;
}) {
  const [view, setView] = useState<OwnerView>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  // Un nouvel essai se voit : la silhouette remplace l'erreur, le bouton du résumé
  // l'annonce. Une fiche complète reste affichée pendant qu'elle se recharge.
  const retry = useCallback(() => {
    setView((current) => {
      if (current.status === "error") return { status: "loading" };
      if (current.status === "ready" && current.summaryOnly)
        return { ...current, retrying: true };
      return current;
    });
    setAttempt((previous) => previous + 1);
  }, []);

  // Une sortie en attente ou refusée s'ouvre depuis l'appareil ; les autres depuis
  // l'API, avec le résumé local en secours si le réseau manque.
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const local = await getLocalActivity(playerId, activityId).catch(
        () => undefined,
      );
      if (controller.signal.aborted) return;
      if (local?.pendingSync || local?.syncRejection) {
        setView({ status: "ready", activity: local, summaryOnly: false });
        return;
      }
      try {
        const activity = await apiClient.getActivity(
          activityId,
          controller.signal,
        );
        if (!controller.signal.aborted)
          setView(
            activity.playerId === playerId
              ? { status: "ready", activity, summaryOnly: false }
              : { status: "missing" },
          );
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403, 404].includes(error.status))
          setView({ status: "missing" });
        else if (local)
          setView({ status: "ready", activity: local, summaryOnly: true });
        else setView({ status: "error" });
      }
    };
    void load();
    return () => controller.abort();
  }, [playerId, activityId, attempt]);

  const pending = view.status === "ready" && view.activity.pendingSync;
  const exportableId =
    view.status === "ready" &&
    !view.summaryOnly &&
    !view.activity.pendingSync &&
    !view.activity.syncRejection
      ? view.activity.id
      : undefined;
  useEffect(() => onExportable(exportableId), [exportableId, onExportable]);

  useEffect(() => {
    window.addEventListener("online", retry);
    if (pending) window.addEventListener(WORKOUT_OUTBOX_CHANGED, retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener(WORKOUT_OUTBOX_CHANGED, retry);
    };
  }, [pending, retry]);

  if (view.status === "ready") {
    const { activity, summaryOnly, retrying = false } = view;
    // Le rayon confirmé par le serveur réinitialise le réglage (sortie envoyée, relecture).
    return (
      <OwnerReport
        key={`${activity.id}:${activity.privacyRadiusMeters ?? "local"}`}
        activity={activity}
        summaryOnly={summaryOnly}
        retrying={retrying}
        onRetry={retry}
      />
    );
  }
  if (view.status === "loading") return <ActivityDetailSkeleton />;
  if (view.status === "missing") return <MissingActivity />;
  return <LoadError onRetry={retry} />;
}

function OwnerActivityDetail({ activityId }: { activityId: string }) {
  const { player } = useAuth();
  const fromHome =
    new URLSearchParams(useLocation().search).get("depuis") === "accueil";
  const [exportableId, setExportableId] = useState<string>();

  return (
    <>
      <DetailHeader
        back={
          <FriendsBackButton
            to={fromHome ? "/accueil" : "/profil?onglet=activites"}
            label=""
            accessibleLabel={
              fromHome ? "Retour à l’accueil" : "Retour aux activités du profil"
            }
          />
        }
        actions={
          exportableId && <ActivityExportMenu activityId={exportableId} />
        }
      />
      <IonContent>
        <main className="sq-activity-detail">
          {player && (
            <OwnerActivityContent
              key={`${player.id}/${activityId}`}
              playerId={player.id}
              activityId={activityId}
              onExportable={setExportableId}
            />
          )}
        </main>
      </IonContent>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sortie d'un ami
// ---------------------------------------------------------------------------

/** L'API répond 404 dans tous les cas de refus ; 400 pour une adresse mal formée. */
function isUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 404 || error.status === 400)
  );
}

/** Détail d'un ami : la série déjà masquée par l'API, ni export ni réglage. */
function FriendReport({ detail }: { detail: FriendActivityDetailDto }) {
  const { player, activity } = detail;
  const facts = useMemo(() => friendOutingFacts(activity), [activity]);
  const trace = useMemo(
    () =>
      friendTraceDisplay(
        activity.series,
        friendTracePortions(activity.series),
        activity.privacyRadiusMeters,
      ),
    [activity.series, activity.privacyRadiusMeters],
  );

  return (
    <ActivityDetailReport
      facts={facts}
      series={activity.series}
      trace={trace}
      athlete={<ActivityDetailAthlete player={player} />}
    />
  );
}

type FriendView =
  | { status: "loading" | "missing" | "error" }
  | { status: "ready"; detail: FriendActivityDetailDto };

function FriendActivityContent({
  playerId,
  activityId,
}: {
  playerId: string;
  activityId: string;
}) {
  const [view, setView] = useState<FriendView>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setView({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiClient.getFriendActivity(playerId, activityId, controller.signal).then(
      (detail) => {
        if (!controller.signal.aborted) setView({ status: "ready", detail });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setView(
          isUnavailable(error) ? { status: "missing" } : { status: "error" },
        );
      },
    );
    return () => controller.abort();
  }, [playerId, activityId, attempt]);

  // Après une panne, le retour du réseau relance le chargement.
  const failed = view.status === "error";
  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [failed, retry]);

  if (view.status === "ready") return <FriendReport detail={view.detail} />;
  if (view.status === "loading") return <ActivityDetailSkeleton />;
  if (view.status === "missing") return <MissingActivity />;
  return <LoadError onRetry={retry} />;
}

function FriendActivityDetail({
  playerId,
  activityId,
}: {
  playerId: string;
  activityId: string;
}) {
  const { player } = useAuth();

  return (
    <>
      <DetailHeader
        back={
          <FriendsBackButton
            to="/amis?onglet=activites"
            label=""
            accessibleLabel="Retour aux activités des amis"
          />
        }
      />
      <IonContent>
        <main className="sq-activity-detail">
          {player && (
            <FriendActivityContent
              key={`${player.id}/${playerId}/${activityId}`}
              playerId={playerId}
              activityId={activityId}
            />
          )}
        </main>
      </IonContent>
    </>
  );
}

/**
 * Détail d'une sortie : celle du joueur connecté (/activites/:activityId) ou celle d'un
 * ami (/amis/:playerId/activites/:activityId).
 */
export default function ActivityDetail() {
  const { activityId = "", playerId } = useParams<{
    activityId: string;
    playerId: string;
  }>();

  return playerId === undefined ? (
    <OwnerActivityDetail activityId={activityId} />
  ) : (
    <FriendActivityDetail playerId={playerId} activityId={activityId} />
  );
}
