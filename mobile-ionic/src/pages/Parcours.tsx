import React from "react";
import { IonContent, IonIcon, IonPage, IonSearchbar } from "@ionic/react";
import {
  Link,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { flushSync } from "react-dom";
import { useRef } from "react";
import { compassOutline } from "ionicons/icons";
import TopBar from "../components/TopBar";
import QuestTracePreview from "../components/QuestTracePreview";
import { DEMO_PUBLIC_ROUTES } from "../data/demo";
import "./Parcours.css";

type RouteFilter = "pres_de_moi" | "course" | "velo";

const Parcours: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const rawFilter = params.get("sport");
  const filter: RouteFilter =
    rawFilter === "course" || rawFilter === "velo" ? rawFilter : "pres_de_moi";
  const searchQuery = params.get("q") ?? "";
  const setFilter = (value: RouteFilter) =>
    setParams(
      (current) => {
        current.set("sport", value);
        return current;
      },
      { replace: true },
    );
  const setSearchQuery = (value: string) =>
    setParams(
      (current) => {
        current.set("q", value);
        return current;
      },
      { replace: true },
    );
  const transitioning = useRef(false);

  const filteredRoutes = DEMO_PUBLIC_ROUTES.filter((route) => {
    const matchesSearch =
      searchQuery.trim() === "" ||
      route.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      route.author.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (filter === "course") return route.type === "run";
    if (filter === "velo") return route.type === "cycle";
    return true;
  });

  const handleSelectRoute = (
    event: React.MouseEvent<HTMLAnchorElement>,
    id: string,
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
    source.style.viewTransitionName = `route-${id}`;
    const update = () => {
      source.style.viewTransitionName = "";
      if (
        window.location.href !== currentUrl ||
        window.history.state?.key !== currentEntry
      )
        return;
      flushSync(() =>
        navigate(`/parcours/${id}`, {
          state: { from: location.pathname + location.search },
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

  return (
    <IonPage>
      <TopBar title="Parcours" />

      <IonContent fullscreen className="sq-parcours-content">
        <main className="sq-parcours-container">
          <header className="sq-parcours-header">
            <h1 className="sq-parcours-title">Bibliothèque de parcours</h1>
            <p className="sq-parcours-subtitle">
              Explorez les boucles publiques partagées par la communauté.
            </p>
          </header>

          {/* Barre de recherche */}
          <div className="sq-parcours-search-wrap">
            <IonSearchbar
              value={searchQuery}
              onIonInput={(e) => setSearchQuery(e.detail.value ?? "")}
              placeholder="Lieu, nom du parcours..."
              className="sq-parcours-searchbar"
            />
          </div>

          {/* Filtres : Près de moi / Course / Vélo */}
          <div className="sq-parcours-filters" role="tablist">
            <button
              type="button"
              className={`sq-parcours-filter-btn ${filter === "pres_de_moi" ? "is-active" : ""}`}
              onClick={() => setFilter("pres_de_moi")}
            >
              Près de moi
            </button>
            <button
              type="button"
              className={`sq-parcours-filter-btn ${filter === "course" ? "is-active" : ""}`}
              onClick={() => setFilter("course")}
            >
              Course
            </button>
            <button
              type="button"
              className={`sq-parcours-filter-btn ${filter === "velo" ? "is-active" : ""}`}
              onClick={() => setFilter("velo")}
            >
              Vélo
            </button>
          </div>

          {/* Liste des parcours */}
          <section className="sq-parcours-list" aria-label="Liste des parcours">
            {filteredRoutes.map((route) => (
              <Link
                key={route.id}
                className="sq-card sq-card-interactive sq-parcours-card sq-route-shared"
                to={`/parcours/${route.id}`}
                state={{ from: location.pathname + location.search }}
                onClick={(event) => handleSelectRoute(event, route.id)}
              >
                <div className="sq-parcours-trace-col">
                  <QuestTracePreview
                    distanceKm={route.distanceKm}
                    elevationMeters={route.elevationMeters}
                    className="sq-parcours-mini-trace"
                  />
                </div>

                <div className="sq-parcours-info-col">
                  <h2 className="sq-parcours-item-title">{route.title}</h2>
                  <p className="sq-parcours-item-stats">
                    {route.distanceKm} km • {route.elevationMeters} m de
                    dénivelé
                  </p>
                  <p className="sq-parcours-item-meta">
                    À {route.proximityKm} km • Publié par {route.author}
                  </p>
                </div>
              </Link>
            ))}

            {filteredRoutes.length === 0 && (
              <div className="sq-parcours-empty">
                <IonIcon
                  icon={compassOutline}
                  className="sq-parcours-empty-icon"
                />
                <p>Aucun parcours ne correspond à votre recherche.</p>
              </div>
            )}
          </section>
        </main>
      </IonContent>
    </IonPage>
  );
};

export default Parcours;
