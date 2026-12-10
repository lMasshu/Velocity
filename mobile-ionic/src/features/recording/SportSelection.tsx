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
import TopBar from "../../components/TopBar";
import SportPicker from "../../components/SportPicker";
import { AuthContext } from "../../auth/authContext";
import { apiClient } from "../../services/apiClient";
import type { SportType } from "../../services/activityStats";
import { countBySport, favoriteSports } from "../../services/favoriteSports";
import {
  isRecordableSport,
  readLastSport,
  RECORDABLE_SPORTS,
  saveLastSport,
} from "../../services/workoutSport";
import { usesSpeed } from "../../services/activityStats";
import {
  buildPaceAlertTarget,
  formatPaceBound,
  parsePaceBound,
  type PaceAlertConfig,
} from "../../services/paceAlert";
import { RECORDING_PATH } from "../../hooks/useWorkoutInProgress";
import "./SportSelection.css";

/** Parcours de la bibliothèque affiché sur la carte pendant la sortie. */
export interface GuideRoute {
  id: string;
  title: string;
  /** Morceaux visibles du tracé [longitude, latitude] : le départ et l'arrivée de l'auteur sont masqués. */
  pieces: [number, number][][];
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

/** Réécrit une allure lisible en « m:ss » ; laisse la saisie telle quelle sinon. */
function normalizePace(raw: string): string {
  const seconds = parsePaceBound(raw);
  return seconds === null ? raw : formatPaceBound(seconds);
}

/**
 * Une borne de l'alerte : un seul champ. Pour l'allure, la saisie est libre
 * (« 5:30 », « 5.30 », « 530 »…) et se remet en « m:ss » en quittant le champ.
 */
const BoundField: React.FC<{
  label: string;
  placeholder: string;
  pace: boolean;
  value: string;
  onChange: (value: string) => void;
}> = ({ label, placeholder, pace, value, onChange }) => (
  <label>
    <span>{label}</span>
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={pace ? () => onChange(normalizePace(value)) : undefined}
    />
  </label>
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
  // Une valeur par borne : km/h pour la vitesse, min/km saisie librement pour l'allure.
  const [firstBound, setFirstBound] = useState("");
  const [secondBound, setSecondBound] = useState("");
  const [alertError, setAlertError] = useState<string | null>(null);
  const speedUnit = usesSpeed(sport);

  // Changer d'unité (allure ↔ vitesse) vide les bornes pour éviter une lecture erronée.
  const chooseSport = (next: SportType): void => {
    if (usesSpeed(next) !== speedUnit) {
      setFirstBound("");
      setSecondBound("");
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
    // Allure remise en « m:ss » pour le libellé, quelle que soit la forme saisie.
    const first = speedUnit ? firstBound : normalizePace(firstBound);
    const second = speedUnit ? secondBound : normalizePace(secondBound);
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
                : "Bornes en min/km, par exemple 5:30, 5.30 ou 530.",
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
                  <BoundField
                    label={
                      speedUnit ? "Minimum (km/h)" : "Plus rapide (min/km)"
                    }
                    placeholder={speedUnit ? "18" : "5:00"}
                    pace={!speedUnit}
                    value={firstBound}
                    onChange={setFirstBound}
                  />
                  <BoundField
                    label={speedUnit ? "Maximum (km/h)" : "Plus lent (min/km)"}
                    placeholder={speedUnit ? "22" : "6:00"}
                    pace={!speedUnit}
                    value={secondBound}
                    onChange={setSecondBound}
                  />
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
                  Le signal commence après 3 s hors de la plage, se répète tant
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
