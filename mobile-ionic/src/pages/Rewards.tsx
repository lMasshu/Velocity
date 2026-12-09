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
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import PlayerAvatar from "../components/PlayerAvatar";
import ProfileBanner from "../components/ProfileBanner";
import {
  apiClient,
  type RewardCollectionDto,
  type RewardDto,
  type RewardSlot,
  type TrophyRarity,
} from "../services/apiClient";
import { formatMetricNumber } from "../services/formatMetricNumber";
import { REWARDS_CHANGED_EVENT } from "../services/profileBanners";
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

const SECTION_TITLES: Record<RewardSlot, string> = {
  frame: "Cadres d’avatar",
  banner: "Bannières de profil",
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
    let controller = new AbortController();
    // Une liste déjà affichée reste en place si une relecture échoue.
    const read = () => {
      const { signal } = controller;
      apiClient
        .getRewards(signal)
        .then((value) => setLoad({ state: "ready", value }))
        .catch(() => {
          if (signal.aborted) return;
          setLoad((current) =>
            current.state === "ready" ? current : { state: "error" },
          );
        });
    };
    // Ionic garde la vitrine montée pendant un détour par Apparence : elle se relit après
    // un changement de récompense équipée, sans repasser par l'état de chargement.
    const reread = () => {
      controller.abort();
      controller = new AbortController();
      read();
    };

    read();
    window.addEventListener(REWARDS_CHANGED_EVENT, reread);
    return () => {
      window.removeEventListener(REWARDS_CHANGED_EVENT, reread);
      controller.abort();
    };
  }, []);

  const preview = (reward: RewardDto): ReactNode =>
    reward.slot === "banner" ? (
      <ProfileBanner
        banner={{ id: reward.id, imageUrl: reward.imageUrl ?? null }}
        className="rewards-banner"
      />
    ) : (
      <PlayerAvatar
        username={player?.username ?? "?"}
        avatarUrl={player?.avatarUrl}
        frame={reward.id}
        className="rewards-avatar"
      />
    );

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
            Les récompenses se débloquent avec le niveau et en contribuant aux
            objectifs communs des défis collectifs. Elles s’équipent dans les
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

          {load.state === "ready" &&
            (Object.keys(SECTION_TITLES) as RewardSlot[]).map((slot) => (
              <RewardSection
                key={slot}
                slot={slot}
                rewards={load.value.rewards.filter(
                  (reward) => reward.slot === slot,
                )}
                equippedId={load.value.equipped[slot]}
                preview={preview}
              />
            ))}
        </main>
      </IonContent>
    </>
  );
}

function RewardSection({
  slot,
  rewards,
  equippedId,
  preview,
}: {
  slot: RewardSlot;
  rewards: RewardDto[];
  equippedId: string | null;
  preview: (reward: RewardDto) => ReactNode;
}) {
  const headingId = useId();
  if (rewards.length === 0) return null;
  const unlockedCount = rewards.filter(({ unlocked }) => unlocked).length;

  return (
    <section className="rewards-section" aria-labelledby={headingId}>
      <div className="settings-section-heading rewards-heading">
        <h2 id={headingId}>{SECTION_TITLES[slot]}</h2>
        <span className="rewards-count">
          {unlockedCount} sur {rewards.length}
        </span>
      </div>
      <ul className={`rewards-list rewards-list--${slot}`}>
        {rewards.map((reward) => (
          <li
            key={reward.id}
            className={`rewards-card rewards-card--${slot} sq-trophy-${reward.rarity} ${reward.unlocked ? "" : "is-locked"}`}
          >
            {preview(reward)}
            <div className="rewards-copy">
              <strong>{reward.name}</strong>
              <span className="rewards-rarity">
                {RARITY_LABELS[reward.rarity]}
              </span>
              <span className="rewards-condition">{reward.description}</span>
              {reward.unlocked ? (
                equippedId === reward.id ? (
                  <span className="rewards-status">
                    <IonIcon icon={checkmarkCircle} aria-hidden="true" />
                    Équipé
                  </span>
                ) : (
                  <Link to={APPEARANCE_PATH} className="rewards-equip">
                    Équiper dans Apparence
                  </Link>
                )
              ) : (
                <span className="rewards-status">
                  <IonIcon icon={lockClosedOutline} aria-hidden="true" />
                  Verrouillé · {formatMetricNumber(reward.progress)} sur{" "}
                  {formatMetricNumber(reward.target)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
