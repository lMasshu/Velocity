import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { useParams } from "react-router-dom";
import ActivityExportActions from "../components/ActivityExportActions";
import "./ActivityDetail.css";

/**
 * Écran de détail d'une sortie sauvegardée.
 *
 * TODO : afficher le tracé, les statistiques et le découpage de la sortie.
 * Seules les actions d'export (GPX et Strava) sont branchées pour l'instant.
 */
export default function ActivityDetail(): React.JSX.Element {
  const { activityId = "" } = useParams<{ activityId: string }>();
  return (
    <IonPage>
      <IonHeader className="top-bar" translucent>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/profil" text="" aria-label="Retour" />
          </IonButtons>
          <IonTitle>Détail de la sortie</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent fullscreen className="sq-activity-detail-content">
        <main className="sq-activity-detail">
          <section
            className="sq-card sq-activity-detail-todo"
            aria-labelledby="activity-detail-heading"
          >
            <span className="sq-activity-detail-eyebrow">
              Sortie enregistrée
            </span>
            <h1 id="activity-detail-heading">Détail de la sortie</h1>
            <p>
              TODO — le tracé, les statistiques et le découpage de cette sortie
              restent à intégrer.
            </p>
          </section>

          <footer className="sq-activity-detail-actions">
            <ActivityExportActions activityId={activityId} />
          </footer>
        </main>
      </IonContent>
    </IonPage>
  );
}
