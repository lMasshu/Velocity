import { useEffect, useState } from "react";
import { IonContent, IonFooter, IonIcon, IonPage } from "@ionic/react";
import { navigateCircle } from "ionicons/icons";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import ActivityTrace from "../../components/ActivityTrace";
import DifficultyStars from "../../components/DifficultyStars";
import TopBar from "../../components/TopBar";
import {
  RECORDING_PATH,
  useWorkoutInProgress,
} from "../../hooks/useWorkoutInProgress";
import { formatActiveDuration } from "../../services/activityStats";
import { ApiError, apiClient } from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import { sportLabel } from "../../services/friendActivityFormat";
import {
  DIFFICULTY_LABELS,
  distanceFromMeLabel,
  formatKm,
  isLibraryRoute,
  peopleLabel,
  routeDisplayTitle,
  SHARED_ROUTE_LABEL,
  traceEnds,
  type LibraryRouteDto,
} from "../../services/libraryRoutes";
import { reversePlaceName } from "../../services/mapboxGeocoding";
import type { RouteLinkState } from "./Parcours";
import { useLibraryRouteRemoval } from "./useLibraryRouteRemoval";
import type { WorkoutLaunchState } from "../recording/SportSelection";
import "./Parcours.css";
import "./ParcoursDetail.css";

type DetailState =
  | { status: "loading" }
  | { status: "ready"; route: LibraryRouteDto }
  | { status: "missing" }
  | { status: "error"; message: string };

/**
 * Note sous les lieux d'un parcours masqué (#120, #203). Un parcours communautaire cache
 * 200 m au moins, donc aucun point visible à moins de 100 m ; un parcours partagé garde le
 * rayon choisi par son auteur, « Aucun » compris (#210) : rien n'y est promis.
 */
function maskNotice(route: LibraryRouteDto): string {
  if (route.source === "community")
    return "Le départ et l’arrivée de la personne qui a créé ce parcours restent masqués pour protéger son domicile : le tracé commence et s’arrête à au moins 100 m de ces points.";
  if (route.mine)
    return "Les autres joueurs voient ce tracé avec la distance masquée choisie en le publiant, ou en entier si vous avez choisi « Aucun ». Changer le réglage de votre carte ne le modifie pas.";
  return "Le membre qui a partagé ce parcours a choisi ce qui reste masqué autour de son départ et de son arrivée.";
}

/** Lieu de départ ou d'arrivée : nom de la rue si Mapbox répond, sinon un libellé neutre. */
function usePlaceName(
  point: [number, number] | undefined,
): string | null | undefined {
  const [name, setName] = useState<string | null | undefined>(undefined);
  const lng = point?.[0];
  const lat = point?.[1];
  useEffect(() => {
    if (lng === undefined || lat === undefined) return;
    const controller = new AbortController();
    setName(undefined);
    const token = (
      (import.meta.env.VITE_MAPBOX_TOKEN as string | undefined) ||
      (import.meta.env.MAPBOX_TOKEN as string | undefined) ||
      ""
    ).trim();
    void reversePlaceName([lng, lat], token, controller.signal).then(
      (place) => {
        if (!controller.signal.aborted) setName(place);
      },
    );
    return () => controller.abort();
  }, [lng, lat]);
  return name;
}

export default function ParcoursDetail(): React.JSX.Element {
  const { routeId } = useParams<{ routeId: string }>();
  const { state } = useLocation() as { state: Partial<RouteLinkState> | null };
  const navigate = useNavigate();
  const workoutInProgress = useWorkoutInProgress();
  const from =
    typeof state?.from === "string" && /^\/parcours(?:\?|$)/.test(state.from)
      ? state.from
      : "/parcours";
  // Parcours transmis par la liste : affiché tout de suite, puis rafraîchi.
  const passed =
    isLibraryRoute(state?.route) && state.route.id === routeId
      ? state.route
      : undefined;
  const distanceFromMe =
    passed && typeof state?.route?.distanceFromOriginMeters === "number"
      ? state.route.distanceFromOriginMeters
      : null;
  const [detail, setDetail] = useState<DetailState>(
    passed ? { status: "ready", route: passed } : { status: "loading" },
  );
  const [attempt, setAttempt] = useState(0);

  // Après le retrait, retour à la liste, qui se relit d'elle-même.
  const removal = useLibraryRouteRemoval(() => {
    if (state?.from) navigate(-1);
    else navigate(from, { replace: true });
  });

  useEffect(() => {
    if (!routeId) return;
    const controller = new AbortController();
    apiClient.getLibraryRoute(routeId, controller.signal).then(
      (route) => setDetail({ status: "ready", route }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          setDetail({ status: "missing" });
          return;
        }
        // Le parcours transmis par la liste reste affiché si le rafraîchissement échoue.
        setDetail((current) =>
          current.status === "ready"
            ? current
            : {
                status: "error",
                message:
                  error instanceof Error
                    ? error.message
                    : "Impossible de charger le parcours.",
              },
        );
      },
    );
    return () => controller.abort();
  }, [routeId, attempt]);

  const route = detail.status === "ready" ? detail.route : undefined;
  const ends = route ? traceEnds(route.trace) : undefined;
  // Parcours communautaire ou partagé : bouts visibles du tracé, jamais le départ de
  // son auteur (#120, #203).
  const masked = route !== undefined && route.source !== "imported";
  const startName = usePlaceName(ends?.start);
  const endName = usePlaceName(
    route && (masked || !route.isLoop) ? ends?.end : undefined,
  );

  const launch = () => {
    if (!route || workoutInProgress) return;
    const launchState: WorkoutLaunchState = {
      autoStart: true,
      sport: route.activityType,
      view: "map",
      guideRoute: {
        id: route.id,
        title: routeDisplayTitle(route),
        pieces: route.trace,
      },
    };
    navigate(RECORDING_PATH, { state: launchState });
  };

  const place = (name: string | null | undefined, fallback: string) =>
    name === undefined ? "…" : (name ?? fallback);

  return (
    <IonPage>
      <TopBar title="Parcours" />
      <IonContent>
        <main className="sq-route-detail">
          <Link
            to={from}
            onClick={(event) => {
              if (
                !state?.from ||
                event.button !== 0 ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                event.altKey
              )
                return;
              event.preventDefault();
              navigate(-1);
            }}
          >
            Retour aux parcours
          </Link>

          {detail.status === "loading" && (
            <div
              className="sq-card sq-route-detail-placeholder sq-skeleton-region"
              aria-busy="true"
            >
              <span className="sq-visually-hidden" role="status">
                Chargement du parcours…
              </span>
            </div>
          )}

          {detail.status === "missing" && (
            <div>
              <h1>Parcours introuvable</h1>
              <p className="sq-route-detail-muted">
                Ce parcours n’existe pas ou n’est plus publié.
              </p>
            </div>
          )}

          {detail.status === "error" && (
            <div className="sq-parcours-notice" role="alert">
              <p>{detail.message}</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Réessayer
              </button>
            </div>
          )}

          {route && (
            <article
              className="sq-card sq-route-shared sq-route-detail-card"
              style={{ viewTransitionName: `route-${route.id}` }}
            >
              <ActivityTrace
                portions={route.trace.map((points) => ({ points }))}
                label={`Tracé : ${routeDisplayTitle(route)}`}
              />
              <header className="sq-route-detail-header">
                <div className="sq-parcours-item-heading">
                  <h1>{routeDisplayTitle(route)}</h1>
                  <DifficultyStars
                    difficulty={route.difficulty}
                    label={`Difficulté : ${DIFFICULTY_LABELS[route.difficulty]}`}
                  />
                </div>
                <p className="sq-route-detail-muted">
                  {sportLabel(route.activityType)} •{" "}
                  {route.source === "imported" ? (
                    <>
                      Itinéraire importé d’OpenStreetMap
                      {route.completionCount > 0 && (
                        <>
                          {" "}
                          • {formatMetricNumber(route.completionCount)}{" "}
                          {route.completionCount > 1 ? "passages" : "passage"}
                        </>
                      )}
                    </>
                  ) : route.source === "published" ? (
                    route.mine ? (
                      "Partagé par vous"
                    ) : (
                      SHARED_ROUTE_LABEL
                    )
                  ) : (
                    <>
                      Fait par {peopleLabel(route.playerCount)} •{" "}
                      {formatMetricNumber(route.completionCount)}{" "}
                      {route.completionCount > 1 ? "passages" : "passage"}
                    </>
                  )}
                </p>
              </header>

              <dl className="sq-route-detail-stats">
                <div>
                  <dt>Distance</dt>
                  <dd>{formatKm(route.distanceMeters)}</dd>
                </div>
                <div>
                  <dt>Dénivelé positif</dt>
                  <dd>{formatMetricNumber(route.elevationGainMeters)} m</dd>
                </div>
                <div>
                  <dt>Durée habituelle</dt>
                  <dd>
                    {route.medianDurationSeconds > 0
                      ? formatActiveDuration(route.medianDurationSeconds)
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>Type</dt>
                  <dd>{route.isLoop ? "Boucle" : "Aller simple"}</dd>
                </div>
              </dl>

              <dl className="sq-route-detail-places">
                <div>
                  <dt>{masked ? "Début du tracé" : "Départ"}</dt>
                  <dd>
                    {place(startName, "Point de départ du tracé")}
                    {distanceFromMe !== null && (
                      <span className="sq-route-detail-muted">
                        {" "}
                        ({distanceFromMeLabel(distanceFromMe)} de vous)
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{masked ? "Fin du tracé" : "Arrivée"}</dt>
                  <dd>
                    {route.isLoop && !masked
                      ? "Retour au départ"
                      : place(endName, "Point d’arrivée du tracé")}
                  </dd>
                </div>
              </dl>
              {masked && (
                <p className="sq-route-detail-muted">{maskNotice(route)}</p>
              )}
              {route.mine && (
                <button
                  type="button"
                  className="sq-button-secondary sq-route-detail-remove"
                  disabled={removal.removing}
                  onClick={() => removal.confirmRemoval(route.id)}
                >
                  Retirer de la bibliothèque
                </button>
              )}
            </article>
          )}
        </main>
      </IonContent>
      {route && (
        <IonFooter className="sq-route-detail-footer">
          {workoutInProgress && (
            <p className="sq-route-detail-muted" id="route-launch-hint">
              Une sortie est déjà en cours : terminez-la avant d’en lancer une
              autre.
            </p>
          )}
          <button
            type="button"
            className="sq-button-primary sq-route-detail-launch"
            disabled={workoutInProgress}
            aria-describedby={
              workoutInProgress ? "route-launch-hint" : undefined
            }
            onClick={launch}
          >
            <IonIcon icon={navigateCircle} aria-hidden="true" />
            Lancer l’activité sur ce parcours
          </button>
        </IonFooter>
      )}
      {removal.alert}
    </IonPage>
  );
}
