import { useRef } from "react";
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonModal,
  IonTitle,
  IonToolbar,
} from "@ionic/react";

interface Credit {
  /** Visuel concerné, tel que l'affiche le défi. */
  target: string;
  title: string;
  author: string;
  source: string;
  license: string;
  licenseUrl: string;
}

/**
 * Sources des visuels des défis collectifs : les silhouettes de la France et
 * des régions (data/territoryShapes.ts) et la photo du Défi de Noël
 * (docs/illustrations/defis-collectifs/README.md). Une image téléversée par
 * l'administration en dehors de ce lot n'apparaît pas ici.
 */
const CREDITS: Credit[] = [
  {
    target: "Silhouettes de la France et des régions",
    title: "france-geojson, d'après IGN ADMIN EXPRESS",
    author: "Grégoire David",
    source: "https://github.com/gregoiredavid/france-geojson",
    license: "Licence Ouverte 2.0",
    licenseUrl: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/",
  },
  {
    target: "Pays voisins de la France",
    title: "Natural Earth, admin 0 countries (10 m)",
    author: "Natural Earth",
    source: "https://www.naturalearthdata.com/",
    license: "Domaine public",
    licenseUrl: "https://www.naturalearthdata.com/about/terms-of-use/",
  },
  {
    target: "Défi de Noël",
    title: "Münster, Lichtermarkt -- 2018 -- 2442",
    author: "Dietmar Rabich",
    source:
      "https://commons.wikimedia.org/wiki/File:M%C3%BCnster,_Lichtermarkt_--_2018_--_2442.jpg",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  },
];

export default function CollectiveChallengeCredits({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const modal = useRef<HTMLIonModalElement>(null);

  return (
    <IonModal
      ref={modal}
      isOpen={isOpen}
      onDidDismiss={onClose}
      aria-label="Crédits des visuels des défis collectifs"
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>Crédits</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => void modal.current?.dismiss()}>
              Fermer
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <p className="sq-defis-quest-metrics">
          Contours simplifiés pour les bandeaux ; photo recadrée, sous la
          licence de sa source.
        </p>
        <ul className="sq-defis-raid-history">
          {CREDITS.map((item) => (
            <li key={item.source}>
              <strong>{item.target}</strong>
              <span>
                <a href={item.source} target="_blank" rel="noopener noreferrer">
                  « {item.title} »
                </a>{" "}
                — {item.author},{" "}
                <a
                  href={item.licenseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.license}
                </a>
              </span>
            </li>
          ))}
        </ul>
      </IonContent>
    </IonModal>
  );
}
