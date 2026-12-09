import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import { checkmarkCircle, lockClosedOutline } from "ionicons/icons";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import PlayerAvatar from "../components/PlayerAvatar";
import {
  apiClient,
  type RewardCollectionDto,
  type TrophyRarity,
} from "../services/apiClient";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { APPEARANCE_PATH } from "../services/rewardPaths";
import "./Settings.css";
import "./Rewards.css";

type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; value: RewardCollectionDto };

const RARITY_LABELS: Record<TrophyRarity, string> = {
  common: "Commun",
  uncommon: "Peu commun",
  rare: "Rare",
  epic: "Épique",
  legendary: "Légendaire",
};

/**
 * Vitrine des récompenses (#168) : débloquées ou verrouillées avec leur condition, sans
 * bouton pour les activer. Elles s'équipent dans Paramètres › Apparence. Rendue dans
 * l'IonPage stable de la route (voir App.tsx).
 */
export default function Rewards() {
  const { player } = useAuth();
  const [load, setLoad] = useState<Load>({ state: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then((value) => setLoad({ state: "ready", value }))
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ state: "error" });
      });
    return () => controller.abort();
  }, []);

  const frames =
    load.state === "ready"
      ? load.value.rewards.filter(({ slot }) => slot === "frame")
      : [];
  const unlockedCount = frames.filter(({ unlocked }) => unlocked).length;

  return (
    <>
      <IonHeader className="top-bar">
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/profil" text="" aria-label="Retour" />
          </IonButtons>
          <IonTitle>
            <h1 className="settings-title">Récompenses</h1>
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="settings-page-content">
        <main className="settings-container rewards-page">
          <p className="rewards-intro">
            Les cadres d’avatar se débloquent avec le niveau et en contribuant
            aux objectifs communs des défis collectifs. Ils s’équipent dans les
            paramètres d’apparence.
          </p>

          {load.state === "loading" && (
            <p className="rewards-state" role="status">
              Chargement des récompenses…
            </p>
          )}
          {load.state === "error" && (
            <p className="rewards-state" role="alert">
              Les récompenses sont indisponibles pour le moment.
            </p>
          )}

          {load.state === "ready" && (
            <section aria-labelledby="rewards-frames-heading">
              <div className="settings-section-heading rewards-heading">
                <h2 id="rewards-frames-heading">Cadres d’avatar</h2>
                <span className="rewards-count">
                  {unlockedCount} sur {frames.length}
                </span>
              </div>
              <ul className="rewards-list">
                {frames.map((reward) => {
                  const equipped = load.value.equipped.frame === reward.id;
                  return (
                    <li
                      key={reward.id}
                      className={`rewards-card sq-trophy-${reward.rarity} ${reward.unlocked ? "" : "is-locked"}`}
                    >
                      <PlayerAvatar
                        username={player?.username ?? "?"}
                        avatarUrl={player?.avatarUrl}
                        frame={reward.id}
                        className="rewards-avatar"
                      />
                      <div className="rewards-copy">
                        <strong>{reward.name}</strong>
                        <span className="rewards-rarity">
                          {RARITY_LABELS[reward.rarity]}
                        </span>
                        <span className="rewards-condition">
                          {reward.description}
                        </span>
                        {reward.unlocked ? (
                          equipped ? (
                            <span className="rewards-status">
                              <IonIcon
                                icon={checkmarkCircle}
                                aria-hidden="true"
                              />
                              Équipé
                            </span>
                          ) : (
                            <Link
                              to={APPEARANCE_PATH}
                              className="rewards-equip"
                            >
                              Équiper dans Apparence
                            </Link>
                          )
                        ) : (
                          <span className="rewards-status">
                            <IonIcon
                              icon={lockClosedOutline}
                              aria-hidden="true"
                            />
                            Verrouillé · {formatMetricNumber(reward.progress)}{" "}
                            sur {formatMetricNumber(reward.target)}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </main>
      </IonContent>
    </>
  );
}
