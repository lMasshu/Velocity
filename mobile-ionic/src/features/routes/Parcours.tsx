import React, { useEffect, useRef, useState } from "react";
import { IonContent, IonIcon, IonPage } from "@ionic/react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { flushSync } from "react-dom";
import {
  compassOutline,
  peopleOutline,
  swapVerticalOutline,
} from "ionicons/icons";
import TopBar from "../../components/TopBar";
import ActivityTrace from "../../components/ActivityTrace";
import DifficultyStars from "../../components/DifficultyStars";
import { useGeolocationTracker } from "../../hooks/useGeolocationTracker";
import { apiClient } from "../../services/apiClient";
import type { SportType } from "../../services/activityStats";
import { sportLabel } from "../../services/friendActivityFormat";
import {
  DEFAULT_ROUTE_RADIUS_KM,
  DEFAULT_ROUTE_SORT,
  DIFFICULTY_LABELS,
  distanceFromMeLabel,
  formatKm,
  isRouteRadius,
  isRouteSort,
  LIBRARY_ROUTES_CHANGED_EVENT,
  peopleLabel,
  ROUTE_RADIUS_KM,
  ROUTE_SORTS,
  routeCountLabel,
  routeDisplayTitle,
  SHARED_ROUTE_LABEL,
  type NearbyLibraryRouteDto,
  type RouteRadiusKm,
  type RouteSort,
} from "../../services/libraryRoutes";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import {
  isRecordableSport,
  RECORDABLE_SPORTS,
} from "../../services/workoutSport";
import "./Parcours.css";

type Origin = { latitude: number; longitude: number };

type ListState =
  | { status: "loading" }
  | { status: "ready"; routes: NearbyLibraryRouteDto[] }
  | { status: "error"; message: string };

/** État transmis à la fiche : le parcours s'affiche sans attendre la réponse. */
export interface RouteLinkState {
  from: string;
  route?: NearbyLibraryRouteDto;
}

const Parcours: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  // Ionic garde les onglets montés : le GPS ne tourne que sur la liste visible.
  const pageActive = location.pathname === "/parcours";
  const [params, setParams] = useSearchParams();
  const rawSport = params.get("sport");
  const sport: SportType | null = isRecordableSport(rawSport) ? rawSport : null;
  const rawRadius = Number(params.get("rayon"));
  const radiusKm: RouteRadiusKm = isRouteRadius(rawRadius)
    ? rawRadius
    : DEFAULT_ROUTE_RADIUS_KM;
  const rawSort = params.get("tri");
  const sort: RouteSort = isRouteSort(rawSort) ? rawSort : DEFAULT_ROUTE_SORT;
  const setParam = (key: string, value: string | null) =>
    setParams(
      (current) => {
        if (value === null) current.delete(key);
        else current.set(key, value);
        return current;
      },
      { replace: true },
    );

  // Une seule position suffit : le GPS s'arrête dès le premier relevé.
  const [origin, setOrigin] = useState<Origin | null>(null);
  const gps = useGeolocationTracker(pageActive && origin === null);
  useEffect(() => {
    if (!origin && gps.position) {
      setOrigin({
        latitude: gps.position.latitude,
        longitude: gps.position.longitude,
      });
    }
  }, [gps.position, origin]);

  const [list, setList] = useState<ListState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!origin) return;
    const controller = new AbortController();
    setList({ status: "loading" });
    apiClient
      .getLibraryRoutes({ ...origin, radiusKm, sport, sort }, controller.signal)
      .then(
        (routes) => setList({ status: "ready", routes }),
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setList({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Impossible de charger les parcours.",
          });
        },
      );
    return () => controller.abort();
  }, [origin, radiusKm, sport, sort, attempt]);

  // Un parcours publié ou retiré depuis une sortie ou sa fiche : la liste se relit.
  useEffect(() => {
    const reload = () => setAttempt((n) => n + 1);
    window.addEventListener(LIBRARY_ROUTES_CHANGED_EVENT, reload);
    return () =>
      window.removeEventListener(LIBRARY_ROUTES_CHANGED_EVENT, reload);
  }, []);

  const linkState = (route: NearbyLibraryRouteDto): RouteLinkState => ({
    from: location.pathname + location.search,
    route,
  });
  const transitioning = useRef(false);
  const handleSelectRoute = (
    event: React.MouseEvent<HTMLAnchorElement>,
    route: NearbyLibraryRouteDto,
  ) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    event.preventDefault();
    if (transitioning.current) return;
    transitioning.current = true;
    const source = event.currentTarget;
    const currentUrl = window.location.href;
    const currentEntry = window.history.state?.key;
    source.style.viewTransitionName = `route-${route.id}`;
    const update = () => {
      source.style.viewTransitionName = "";
      if (
        window.location.href !== currentUrl ||
        window.history.state?.key !== currentEntry
      )
        return;
      flushSync(() =>
        navigate(`/parcours/${route.id}`, {
          state: linkState(route),
        }),
      );
    };
    try {
      const transition = document.startViewTransition(update);
      void transition.ready.catch(() => {});
      void transition.finished
        .catch(() => {})
        .finally(() => {
          source.style.viewTransitionName = "";
          transitioning.current = false;
        });
    } catch {
      source.style.viewTransitionName = "";
      transitioning.current = false;
      update();
    }
  };

  const locating = origin === null && gps.status !== "denied";
  const loading = locating || (origin !== null && list.status === "loading");
  const nextRadius = ROUTE_RADIUS_KM.find((radius) => radius > radiusKm);

  return (
    <IonPage>
      <TopBar title="Parcours" />

      <IonContent fullscreen className="sq-parcours-content">
        <main className="sq-parcours-container">
          <header className="sq-parcours-header">
            <h1 className="sq-parcours-title">Bibliothèque de parcours</h1>
            <p className="sq-parcours-subtitle">
              Les parcours faits par au moins 3 personnes autour de vous, et les
              itinéraires balisés importés d’OpenStreetMap.
            </p>
          </header>

          <div className="sq-parcours-filters">
            <label className="sq-parcours-sport-field">
              <span className="sq-parcours-filter-label">Sport</span>
              <select
                value={sport ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setParam("sport", isRecordableSport(value) ? value : null);
                }}
              >
                <option value="">Tous les sports</option>
                {RECORDABLE_SPORTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="sq-parcours-sport-field">
              <span
                id="parcours-radius-label"
                className="sq-parcours-filter-label"
              >
                Rayon
              </span>
              <div
                className="sq-parcours-filter-row"
                role="group"
                aria-labelledby="parcours-radius-label"
              >
                {ROUTE_RADIUS_KM.map((radius) => (
                  <button
                    key={radius}
                    type="button"
                    className={`sq-parcours-filter-btn ${radius === radiusKm ? "is-active" : ""}`}
                    aria-pressed={radius === radiusKm}
                    aria-label={`${radius} km autour de moi`}
                    onClick={() => setParam("rayon", String(radius))}
                  >
                    {radius} km
                  </button>
                ))}
              </div>
            </div>
          </div>

          <span className="sq-visually-hidden" role="status">
            {locating
              ? "Localisation en cours…"
              : loading
                ? "Chargement des parcours…"
                : ""}
          </span>

          {gps.status === "denied" && origin === null && (
            <div className="sq-parcours-notice" role="alert">
              <p>
                Autorisez la localisation pour voir les parcours autour de vous.
              </p>
              <button type="button" onClick={gps.retry}>
                Réessayer
              </button>
            </div>
          )}

          {list.status === "error" && origin !== null && (
            <div className="sq-parcours-notice" role="alert">
              <p>{list.message}</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                Réessayer
              </button>
            </div>
          )}

          {/* Le tri ordonne la liste sans la filtrer : il vit au-dessus d'elle, toujours
              rendu pour que l'arrivée des résultats ne la déplace pas. */}
          <div className="sq-parcours-toolbar">
            <p className="sq-parcours-count">
              {!loading && list.status === "ready" && list.routes.length > 0
                ? routeCountLabel(list.routes.length)
                : ""}
            </p>
            <label className="sq-parcours-sort">
              <IonIcon icon={swapVerticalOutline} aria-hidden="true" />
              <span className="sq-visually-hidden">Trier par</span>
              <select
                value={sort}
                onChange={(event) => {
                  const value = event.target.value;
                  setParam(
                    "tri",
                    isRouteSort(value) && value !== DEFAULT_ROUTE_SORT
                      ? value
                      : null,
                  );
                }}
              >
                {ROUTE_SORTS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <section
            className={`sq-parcours-list ${loading ? "sq-skeleton-region" : "sq-content-in"}`}
            aria-label="Liste des parcours"
            aria-busy={loading}
          >
            {loading &&
              [0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="sq-card sq-parcours-card sq-parcours-card-placeholder"
                  aria-hidden="true"
                />
              ))}

            {!loading &&
              list.status === "ready" &&
              list.routes.map((route) => (
                <Link
                  key={route.id}
                  className="sq-card sq-card-interactive sq-parcours-card sq-route-shared"
                  to={`/parcours/${route.id}`}
                  state={linkState(route)}
                  onClick={(event) => handleSelectRoute(event, route)}
                >
                  <ActivityTrace
                    portions={route.trace.map((points) => ({ points }))}
                    label={`Tracé : ${routeDisplayTitle(route)}`}
                    className="sq-parcours-trace"
                  />
                  <div className="sq-parcours-info-col">
                    <div className="sq-parcours-item-heading">
                      <h2 className="sq-parcours-item-title">
                        {routeDisplayTitle(route)}
                      </h2>
                      <DifficultyStars
                        difficulty={route.difficulty}
                        label={`Difficulté : ${DIFFICULTY_LABELS[route.difficulty]}`}
                      />
                    </div>
                    <p className="sq-parcours-item-stats">
                      {sportLabel(route.activityType)} •{" "}
                      {formatKm(route.distanceMeters)} •{" "}
                      {formatMetricNumber(route.elevationGainMeters)} m D+
                    </p>
                    <p className="sq-parcours-item-meta">
                      <span>
                        Départ{" "}
                        {distanceFromMeLabel(route.distanceFromOriginMeters)}
                      </span>
                      <span className="sq-parcours-people">
                        {route.source === "imported" ? (
                          "Itinéraire importé"
                        ) : route.source === "published" ? (
                          route.mine ? (
                            "Partagé par vous"
                          ) : (
                            SHARED_ROUTE_LABEL
                          )
                        ) : (
                          <>
                            <IonIcon icon={peopleOutline} aria-hidden="true" />
                            {peopleLabel(route.playerCount)}
                          </>
                        )}
                      </span>
                    </p>
                  </div>
                </Link>
              ))}

            {!loading &&
              list.status === "ready" &&
              list.routes.length === 0 && (
                <div className="sq-parcours-empty">
                  <IonIcon
                    icon={compassOutline}
                    className="sq-parcours-empty-icon"
                    aria-hidden="true"
                  />
                  <p>
                    Aucun parcours
                    {sport ? ` de ${sportLabel(sport).toLowerCase()}` : ""} à
                    moins de {radiusKm} km.
                  </p>
                  <p className="sq-parcours-empty-hint">
                    Un parcours apparaît ici dès que 3 personnes différentes
                    l’ont fait, ou quand un membre publie une de ses sorties ;
                    les itinéraires balisés d’OpenStreetMap y figurent déjà.
                  </p>
                  {nextRadius && (
                    <button
                      type="button"
                      className="sq-button-secondary"
                      onClick={() => setParam("rayon", String(nextRadius))}
                    >
                      Chercher à {nextRadius} km
                    </button>
                  )}
                </div>
              )}
          </section>
        </main>
      </IonContent>
    </IonPage>
  );
};

export default Parcours;
