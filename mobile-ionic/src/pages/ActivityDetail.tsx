import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import ActivityExportMenu from "../components/ActivityExportMenu";
import ActivityTrace from "../components/ActivityTrace";
import FriendsBackButton from "../components/FriendsBackButton";
import { apiClient, ApiError } from "../services/apiClient";
import { usesSpeed } from "../services/activityStats";
import {
  analyzeRecording,
  type ActivityDetailData,
} from "../services/activityDetail";
import { formatMetricNumber } from "../services/formatMetricNumber";
import {
  formatPaceOrSpeed,
  sportLabel,
} from "../services/friendActivityFormat";
import {
  getLocalActivity,
  WORKOUT_OUTBOX_CHANGED,
} from "../services/workoutOutbox";
import "./ActivityDetail.css";

const dateTime = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "long",
  timeStyle: "short",
});
const distance = (meters: number) =>
  meters < 1000
    ? `${formatMetricNumber(Math.round(meters))} m`
    : `${formatMetricNumber(meters / 1000, { maximumFractionDigits: 2 })} km`;

function duration(totalSeconds: number) {
  const total = Math.round(totalSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours
    ? `${hours} h ${String(minutes).padStart(2, "0")} min ${seconds} s`
    : `${minutes} min ${seconds} s`;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Details({
  activity,
  summaryOnly,
}: {
  activity: ActivityDetailData;
  summaryOnly: boolean;
}) {
  const { recording, activityType } = activity;
  const { tracks, splits, measurements } = useMemo(
    () => analyzeRecording(recording),
    [recording],
  );
  const [trackIndex, setTrackIndex] = useState(0);
  const points = tracks[trackIndex] ?? (recording ? [] : activity.coordinates);
  const hasTrack = points.some(
    ([lng, lat]) => lng !== points[0][0] || lat !== points[0][1],
  );
  const active = recording
    ? recording.activeDurationMs / 1000
    : activity.durationSeconds;
  const elapsed = recording
    ? recording.elapsedDurationMs / 1000
    : (Date.parse(activity.endedAt) - Date.parse(activity.startedAt)) / 1000;
  const source = activity.external
    ? activity.external.deviceName || "Montre connectée"
    : recording?.samples.some((sample) => sample.source === "simulation")
      ? "Simulation GPS"
      : "Téléphone";
  const paceLabel = usesSpeed(activityType)
    ? "Vitesse moyenne"
    : "Allure moyenne";
  return (
    <>
      <header className="sq-detail-heading">
        <h1>{sportLabel(activityType)}</h1>
        <p>
          <time dateTime={activity.startedAt}>
            {dateTime.format(new Date(activity.startedAt))}
          </time>{" "}
          · {source}
        </p>
      </header>
      {activity.syncRejection ? (
        <p role="status">Synchronisation refusée. {activity.syncRejection}</p>
      ) : (
        activity.pendingSync && (
          <p role="status">En attente de synchronisation</p>
        )
      )}
      {summaryOnly && (
        <p role="status">
          Résumé enregistré sur cet appareil. Reconnecte-toi pour charger le
          détail complet.
        </p>
      )}
      <section
        className="sq-card sq-detail-section"
        aria-label="Statistiques de la sortie"
      >
        <dl className="sq-detail-metrics">
          <Metric label="Distance" value={distance(activity.distanceMeters)} />
          <Metric label="Temps actif" value={duration(active)} />
          <Metric
            label={paceLabel}
            value={formatPaceOrSpeed(
              activityType,
              activity.distanceMeters,
              active,
            )}
          />
          <Metric
            label="Dénivelé positif"
            value={`${formatMetricNumber(activity.elevationGainMeters)} m`}
          />
          <Metric label="Temps écoulé" value={duration(elapsed)} />
          {recording && (
            <Metric
              label="Temps en pause"
              value={duration(Math.max(0, elapsed - active))}
            />
          )}
          {activity.xpEarned !== undefined &&
            !activity.pendingSync &&
            !activity.syncRejection && (
              <Metric
                label="Expérience"
                value={`+${formatMetricNumber(activity.xpEarned)} XP`}
              />
            )}
        </dl>
        <p>
          Arrivée le{" "}
          <time dateTime={activity.endedAt}>
            {dateTime.format(new Date(activity.endedAt))}
          </time>
        </p>
      </section>
      {!summaryOnly && (
        <section className="sq-card sq-detail-section">
          <h2>Parcours</h2>
          {tracks.length > 1 && (
            <label>
              Portion du tracé{" "}
              <select
                value={trackIndex}
                onChange={(event) => setTrackIndex(Number(event.target.value))}
              >
                {tracks.map((_, index) => (
                  <option key={index} value={index}>
                    {index + 1} sur {tracks.length}
                  </option>
                ))}
              </select>
            </label>
          )}
          {hasTrack ? (
            <ActivityTrace coordinates={points} label="Tracé de la sortie" />
          ) : (
            <p>Aucun tracé GPS disponible pour cette sortie.</p>
          )}
          {(measurements.highest !== undefined ||
            measurements.fastest !== undefined) && (
            <dl className="sq-detail-metrics">
              {measurements.lowest !== undefined && (
                <Metric
                  label="Altitude minimale"
                  value={`${formatMetricNumber(Math.round(measurements.lowest))} m`}
                />
              )}
              {measurements.highest !== undefined && (
                <Metric
                  label="Altitude maximale"
                  value={`${formatMetricNumber(Math.round(measurements.highest))} m`}
                />
              )}
              {measurements.fastest !== undefined && (
                <Metric
                  label="Vitesse maximale"
                  value={`${formatMetricNumber(measurements.fastest * 3.6, { maximumFractionDigits: 1 })} km/h`}
                />
              )}
            </dl>
          )}
        </section>
      )}
      {splits.length > 0 && (
        <section className="sq-card sq-detail-section">
          <h2>Passages par kilomètre</h2>
          <table>
            <thead>
              <tr>
                <th scope="col">Passage</th>
                <th scope="col">Temps</th>
                <th scope="col">
                  {usesSpeed(activityType) ? "Vitesse" : "Allure"}
                </th>
              </tr>
            </thead>
            <tbody>
              {splits.map((split, index) => (
                <tr key={index}>
                  <th scope="row">
                    {split.meters === 1000
                      ? `Km ${index + 1}`
                      : `${Math.round(split.meters)} derniers m`}
                  </th>
                  <td>{duration(split.seconds)}</td>
                  <td>
                    {formatPaceOrSpeed(
                      activityType,
                      split.meters,
                      split.seconds,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}

type View =
  | { status: "loading" | "missing" | "error" }
  | { status: "ready"; activity: ActivityDetailData; summaryOnly: boolean };

function ActivityContent({
  activityId,
  playerId,
  onExportable,
}: {
  activityId: string;
  playerId: string;
  /** Identifiant exportable (GPX, Strava), ou undefined tant qu'il ne l'est pas. */
  onExportable: (activityId: string | undefined) => void;
}) {
  const [view, setView] = useState<View>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((previous) => previous + 1);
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
  }, [pending]);
  if (view.status === "ready")
    return (
      <>
        <Details activity={view.activity} summaryOnly={view.summaryOnly} />
        {view.summaryOnly && <IonButton onClick={retry}>Réessayer</IonButton>}
      </>
    );
  if (view.status === "loading")
    return <p role="status">Chargement de la sortie…</p>;
  if (view.status === "missing") return <h1>Sortie introuvable</h1>;
  return (
    <>
      <p role="alert">Impossible de charger cette sortie.</p>
      <IonButton onClick={retry}>Réessayer</IonButton>
    </>
  );
}

export default function ActivityDetail() {
  const { activityId = "" } = useParams<{ activityId: string }>();
  const { player } = useAuth();
  const fromHome =
    new URLSearchParams(useLocation().search).get("depuis") === "accueil";
  const [exportableId, setExportableId] = useState<string>();
  return (
    <>
      <IonHeader className="top-bar" translucent>
        <IonToolbar>
          <IonButtons slot="start">
            <FriendsBackButton
              to={fromHome ? "/accueil" : "/profil?onglet=activites"}
              label=""
              accessibleLabel={
                fromHome
                  ? "Retour à l’accueil"
                  : "Retour aux activités du profil"
              }
            />
          </IonButtons>
          <IonTitle>Détail de la sortie</IonTitle>
          <IonButtons slot="end">
            {exportableId && <ActivityExportMenu activityId={exportableId} />}
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <main className="sq-activity-detail">
          {player && (
            <ActivityContent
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
