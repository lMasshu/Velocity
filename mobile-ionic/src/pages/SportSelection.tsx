import React, { useState } from "react";
import { IonContent, IonFooter, IonIcon, IonPage } from "@ionic/react";
import { playCircle } from "ionicons/icons";
import { useNavigate } from "react-router-dom";
import TopBar from "../components/TopBar";
import SportPicker from "../components/SportPicker";
import type { SportType } from "../services/activityStats";
import {
  isRecordableSport,
  readLastSport,
  RECORDABLE_SPORTS,
  saveLastSport,
} from "../services/workoutSport";
import { RECORDING_PATH } from "../hooks/useWorkoutInProgress";
import "./SportSelection.css";

/** Demande transmise à la page d'enregistrement par « Lancer l'activité ». */
export interface WorkoutLaunchState {
  autoStart: true;
  sport: SportType;
  /** Vue affichée au démarrage. */
  view: "stats";
}

/** Page intermédiaire : choix du sport, puis lancement de la sortie. */
const SportSelection: React.FC = () => {
  const navigate = useNavigate();
  // Dernier sport utilisé ; la natation (montre uniquement) n'est pas proposée ici.
  const [sport, setSport] = useState<SportType>(() => {
    const last = readLastSport();
    return isRecordableSport(last) ? last : "run";
  });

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
          <SportPicker
            variant="cards"
            options={RECORDABLE_SPORTS}
            value={sport}
            onChange={setSport}
          />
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
