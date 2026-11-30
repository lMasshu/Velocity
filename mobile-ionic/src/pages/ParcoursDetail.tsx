import { IonContent, IonPage } from "@ionic/react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import QuestTracePreview from "../components/QuestTracePreview";
import TopBar from "../components/TopBar";
import { DEMO_PUBLIC_ROUTES } from "../data/demo";
import { formatMetricNumber } from "../services/formatMetricNumber";
import "./ParcoursDetail.css";

export default function ParcoursDetail(): React.JSX.Element {
  const { routeId } = useParams<{ routeId: string }>();
  const { state } = useLocation();
  const navigate = useNavigate();
  const from =
    typeof state?.from === "string" && /^\/parcours(?:\?|$)/.test(state.from)
      ? state.from
      : "/parcours";
  const route = DEMO_PUBLIC_ROUTES.find((item) => item.id === routeId);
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
          {route ? (
            <article
              className="sq-card sq-route-shared"
              style={{ viewTransitionName: `route-${route.id}` }}
            >
              <QuestTracePreview
                distanceKm={route.distanceKm}
                elevationMeters={route.elevationMeters}
              />
              <h1>{route.title}</h1>
              <p>
                {formatMetricNumber(route.distanceKm)} km •{" "}
                {formatMetricNumber(route.elevationMeters)} m de dénivelé
              </p>
              <p>
                Publié par {route.author} • À{" "}
                {formatMetricNumber(route.proximityKm)} km
              </p>
              <p className="sq-route-demo">
                Aperçu de démonstration — le tracé réel de ce parcours n’est pas
                disponible.
              </p>
            </article>
          ) : (
            <h1>Parcours introuvable</h1>
          )}
        </main>
      </IonContent>
    </IonPage>
  );
}
