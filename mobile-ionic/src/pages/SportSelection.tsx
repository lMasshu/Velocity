import React, { useContext, useEffect, useState } from "react";
import {
  IonContent,
  IonFooter,
  IonIcon,
  IonPage,
  IonToggle,
} from "@ionic/react";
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
import { usesSpeed } from "../services/activityStats";
import {
  buildPaceAlertTarget,
  type PaceAlertConfig,
} from "../services/paceAlert";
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
  /** Alerte d'allure ou de vitesse facultative ; absente = pas d'alerte. */
  paceAlert?: PaceAlertConfig;
}

/** Historique pris en compte pour les sports les plus pratiqués. */
const FAVORITES_HISTORY_DAYS = 365;

/**
 * Assemble une allure « m:ss » à partir des minutes et des secondes saisies.
 * Renvoie « » si les minutes manquent (la validation signalera la borne absente).
 */
function composePace(minutes: string, seconds: string): string {
  const min = minutes.trim();
  if (min === "") return "";
  return `${min}:${(seconds.trim() || "0").padStart(2, "0")}`;
}

/** Une borne d'allure : minutes, « : » visible, secondes. Chiffres uniquement. */
const PaceField: React.FC<{
  label: string;
  minutes: string;
  seconds: string;
  onMinutes: (value: string) => void;
  onSeconds: (value: string) => void;
}> = ({ label, minutes, seconds, onMinutes, onSeconds }) => (
  <div className="sq-pace-alert-time">
    <span className="sq-pace-alert-time-label">{label}</span>
    <div className="sq-pace-alert-time-fields">
      <input
        type="text"
        inputMode="numeric"
        placeholder="5"
        aria-label={`${label} : minutes`}
        maxLength={2}
        value={minutes}
        onChange={(event) => onMinutes(event.target.value.replace(/\D/g, ""))}
      />
      <span aria-hidden="true">:</span>
      <input
        type="text"
        inputMode="numeric"
        placeholder="00"
        aria-label={`${label} : secondes`}
        maxLength={2}
        value={seconds}
        onChange={(event) => onSeconds(event.target.value.replace(/\D/g, ""))}
      />
    </div>
  </div>
);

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
  // Alerte d'allure facultative, désactivée par défaut.
  const [alertOn, setAlertOn] = useState(false);
  // Vitesse (km/h) : une valeur par borne.
  const [firstBound, setFirstBound] = useState("");
  const [secondBound, setSecondBound] = useState("");
  // Allure : minutes et secondes séparées, car le clavier numérique n'a pas « : ».
  const [firstMin, setFirstMin] = useState("");
  const [firstSec, setFirstSec] = useState("");
  const [secondMin, setSecondMin] = useState("");
  const [secondSec, setSecondSec] = useState("");
  const [alertError, setAlertError] = useState<string | null>(null);
  const speedUnit = usesSpeed(sport);

  // Changer d'unité (allure ↔ vitesse) vide les bornes pour éviter une lecture erronée.
  const chooseSport = (next: SportType): void => {
    if (usesSpeed(next) !== speedUnit) {
      setFirstBound("");
      setSecondBound("");
      setFirstMin("");
      setFirstSec("");
      setSecondMin("");
      setSecondSec("");
    }
    setAlertError(null);
    setSport(next);
  };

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
    let paceAlert: PaceAlertConfig | undefined;
    // Allure composée en « m:ss » à partir des deux champs ; vide si les minutes manquent.
    const first = speedUnit ? firstBound : composePace(firstMin, firstSec);
    const second = speedUnit ? secondBound : composePace(secondMin, secondSec);
    if (alertOn) {
      const built = buildPaceAlertTarget(
        speedUnit ? "speed" : "pace",
        first,
        second,
      );
      if (!built.ok) {
        setAlertError(
          built.reason === "missing"
            ? "Renseigne les deux bornes de l'alerte, ou désactive-la."
            : built.reason === "order"
              ? "La première borne doit être inférieure ou égale à la seconde."
              : speedUnit
                ? "Bornes en km/h : nombres positifs, par exemple 18 ou 18,5."
                : "Bornes en min/km au format mm:ss, par exemple 5:00.",
        );
        return;
      }
      paceAlert = {
        unit: speedUnit ? "speed" : "pace",
        target: built.target,
        label: speedUnit
          ? `${first.trim()} – ${second.trim()} km/h`
          : `${first.trim()} – ${second.trim()} min/km`,
      };
    }
    saveLastSport(sport);
    const state: WorkoutLaunchState = {
      autoStart: true,
      sport,
      view: "stats",
      ...(paceAlert ? { paceAlert } : {}),
    };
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
                onChange={chooseSport}
              />
            </section>
          )}
          <section
            className="sq-card sq-pace-alert-card"
            aria-labelledby="pace-alert-heading"
          >
            <div className="sq-pace-alert-head">
              <div>
                <h2 id="pace-alert-heading">
                  {speedUnit ? "Alerte de vitesse" : "Alerte d'allure"}
                </h2>
                <p className="sq-pace-alert-help">
                  Vibre quand ton {speedUnit ? "vitesse" : "allure"} sort de la
                  plage choisie.
                </p>
              </div>
              <IonToggle
                className="sq-pace-alert-switch"
                checked={alertOn}
                onIonChange={(event) => {
                  setAlertOn(event.detail.checked);
                  setAlertError(null);
                }}
              >
                Activer
              </IonToggle>
            </div>
            {alertOn && (
              <>
                <div className="sq-pace-alert-bounds">
                  {speedUnit ? (
                    <>
                      <label>
                        <span>Minimum (km/h)</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="18"
                          value={firstBound}
                          onChange={(event) =>
                            setFirstBound(event.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>Maximum (km/h)</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder="22"
                          value={secondBound}
                          onChange={(event) =>
                            setSecondBound(event.target.value)
                          }
                        />
                      </label>
                    </>
                  ) : (
                    <>
                      <PaceField
                        label="Plus rapide (min/km)"
                        minutes={firstMin}
                        seconds={firstSec}
                        onMinutes={setFirstMin}
                        onSeconds={setFirstSec}
                      />
                      <PaceField
                        label="Plus lent (min/km)"
                        minutes={secondMin}
                        seconds={secondSec}
                        onMinutes={setSecondMin}
                        onSeconds={setSecondSec}
                      />
                    </>
                  )}
                </div>
                <ul className="sq-pace-alert-legend">
                  <li>
                    <span className="sq-pace-alert-glyph" aria-hidden="true">
                      ▮ ▮
                    </span>
                    <span>
                      <strong>
                        Deux pulsations à 1 s d'écart, toutes les 3 s
                      </strong>{" "}
                      : tu vas trop vite, ralentis.
                    </span>
                  </li>
                  <li>
                    <span className="sq-pace-alert-glyph" aria-hidden="true">
                      ▬
                    </span>
                    <span>
                      <strong>Une pulsation longue, toutes les 3 s</strong> : tu
                      vas trop lentement, accélère.
                    </span>
                  </li>
                </ul>
                <p className="sq-pace-alert-help">
                  Le signal commence après 5 s hors de la plage, se répète tant
                  que tu n'y es pas revenu, et seulement avec un GPS fiable.
                </p>
              </>
            )}
            {alertError && (
              <p className="sq-pace-alert-error" role="alert">
                {alertError}
              </p>
            )}
          </section>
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
              onChange={chooseSport}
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
