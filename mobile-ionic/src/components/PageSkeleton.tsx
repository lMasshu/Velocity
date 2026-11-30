import { IonContent, IonPage } from "@ionic/react";

export default function PageSkeleton({
  label = "Chargement",
}: {
  label?: string;
}): React.JSX.Element {
  return (
    <IonPage>
      <IonContent>
        <span role="status" className="sq-visually-hidden">
          {label}
        </span>
        <div className="sq-page-skeleton" aria-busy="true">
          <div className="sq-skeleton sq-skeleton-heading" aria-hidden="true" />
          <div className="sq-skeleton sq-skeleton-map" aria-hidden="true" />
          <div className="sq-skeleton sq-skeleton-card" aria-hidden="true" />
        </div>
      </IonContent>
    </IonPage>
  );
}
