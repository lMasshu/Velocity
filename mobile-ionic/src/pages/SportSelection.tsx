import React, { useContext, useEffect, useState } from "react";
import { IonContent, IonFooter, IonIcon, IonPage } from "@ionic/react";
import { playCircle } from "ionicons/icons";
import { useNavigate } from "react-router-dom";
import TopBar from "../components/TopBar";
import SportPicker from "../components/SportPicker";
import { AuthContext } from "../auth/authContext";
import { apiClient } from "../services/apiClient";
import type { SportType } from "../services/activityStats";
import { countBySport, favoriteSports } from "../services/favoriteSports";
import {
  isRecordableSport,
  readLastSport,
  RECORDABLE_SPORTS,
  saveLastSport,
} from "../services/workoutSport";
import { RECORDING_PATH } from "../hooks/useWorkoutInProgress";
import "./SportSelection.css";

/** Parcours de la bibliothèque affiché sur la carte pendant la sortie. */
export interface GuideRoute {
  id: string;
  title: string;
  /** Tracé [longitude, latitude]. */
  coordinates: [number, number][];
}

/**
 * Demande transmise à la page d'enregistrement par « Lancer l'activité »
 * (choix du sport) ou « Lancer l'activité sur ce parcours » (bibliothèque).
 */
export interface WorkoutLaunchState {
  autoStart: true;
  sport: SportType;
  /** Vue affichée au démarrage : la carte pour suivre un parcours. */
  view: "stats" | "map";
  guideRoute?: GuideRoute;
}

/** Historique pris en compte pour les sports les plus pratiqués. */
const FAVORITES_HISTORY_DAYS = 365;

/** Page intermédiaire : choix du sport, puis lancement de la sortie. */
const SportSelection: React.FC = () => {
  const navigate = useNavigate();
  const player = useContext(AuthContext)?.player;
  // Dernier sport utilisé ; la natation (montre uniquement) n'est pas proposée ici.
  const [sport, setSport] = useState<SportType>(() => {
    const last = readLastSport();
    return isRecordableSport(last) ? last : "run";
  });
  const [counts, setCounts] = useState<Partial<Record<SportType, number>>>({});

  // Sports les plus enregistrés sur un an ; sans réponse, les favoris se limitent au sport pratiqué.
  useEffect(() => {
    if (!player?.id) return;
    let current = true;
    const to = new Date();
    const from = new Date(to.getTime() - FAVORITES_HISTORY_DAYS * 86_400_000);
    apiClient.getActivitySummaries(from, to).then(
      (activities) => {
        if (current) setCounts(countBySport(activities));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [player?.id]);

  const favorites = favoriteSports(player?.practicedSport, counts).map((id) =>
    RECORDABLE_SPORTS.find((option) => option.id === id)!,
  );
  // Chaque sport n'apparaît qu'une fois : les favoris sortent de la liste du dessous.
  const others = RECORDABLE_SPORTS.filter(
    (option) => !favorites.some((favorite) => favorite.id === option.id),
  );
  const othersTitle = favorites.length > 0 ? "Autres sports" : "Sports";

  const launch = (): void => {
    saveLastSport(sport);
    const state: WorkoutLaunchState = { autoStart: true, sport, view: "stats" };
    navigate(RECORDING_PATH, { state });
  };

  return (
    <IonPage>
      <TopBar title="Nouvelle activité" />
      <IonContent fullscreen className="sq-sport-selection-content">
        <main className="sq-sport-selection">
          <header className="sq-sport-selection-header">
            <h1>Quel sport ?</h1>
            <p>Choisis ton activité, puis lance l'enregistrement.</p>
          </header>
          {favorites.length > 0 && (
            <section
              className="sq-sport-selection-group"
              aria-labelledby="sport-favorites-heading"
            >
              <h2 id="sport-favorites-heading">Vos favoris</h2>
              <SportPicker
                variant="cards"
                label="Vos favoris"
                options={favorites}
                value={sport}
                onChange={setSport}
              />
            </section>
          )}
          <section
            className="sq-sport-selection-group"
            aria-labelledby="sport-all-heading"
          >
            <h2 id="sport-all-heading">{othersTitle}</h2>
            <SportPicker
              variant="cards"
              label={othersTitle}
              options={others}
              value={sport}
              onChange={setSport}
            />
          </section>
        </main>
      </IonContent>
      <IonFooter className="sq-sport-selection-footer">
        <button
          type="button"
          className="sq-button-primary sq-sport-selection-launch"
          onClick={launch}
        >
          <IonIcon icon={playCircle} aria-hidden="true" />
          Lancer l'activité
        </button>
      </IonFooter>
    </IonPage>
  );
};

export default SportSelection;
