import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonTitle,
  IonToolbar,
} from "@ionic/react";
import {
  checkmarkCircle,
  chevronForward,
  lockClosedOutline,
} from "ionicons/icons";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/authContext";
import PlayerAvatar from "../../components/PlayerAvatar";
import ProfileBanner from "../../components/ProfileBanner";
import MapMarkerPreview from "./MapMarkerPreview";
import { useThemeMode } from "../../hooks/useThemeMode";
import {
  apiClient,
  type EquippedRewardsDto,
  type RewardCollectionDto,
  type RewardDto,
  type RewardSlot,
  type TrophyRarity,
} from "../../services/apiClient";
import { formatMetricNumber } from "../../services/formatMetricNumber";
import {
  findMapMarker,
  isKnownMarkerReward,
  markerForReward,
} from "../../services/mapMarkers";
import { REWARDS_CHANGED_EVENT } from "../../services/profileBanners";
import {
  findRegionalPalette,
  LIME_FROST_SURFACES,
  REGIONAL_PALETTES,
} from "../../services/regionalPalettes";
import { APPEARANCE_PATH } from "../../services/rewardPaths";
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
  palette: "Palettes régionales",
  marker: "Marqueurs de carte",
};

/** Couleur de la palette, puis les surfaces de Lime Frost qu'elle garde. */
function PaletteSwatches({ reward }: { reward: RewardDto }) {
  const regional = REGIONAL_PALETTES.find(
    ({ rewardId }) => rewardId === reward.id,
  );
  // Une palette que cette version ne connaît pas encore garde un aperçu neutre.
  const colors = [regional?.primary ?? "#94a3b8", ...LIME_FROST_SURFACES];
  return (
    <span
      className="settings-palette-preview rewards-palette"
      aria-hidden="true"
    >
      {colors.map((color) => (
        <span key={color} style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

/**
 * Vitrine des récompenses (#168) : débloquées ou verrouillées avec leur condition, sans
 * bouton pour les activer. Elles s'équipent dans Paramètres › Apparence. Rendue dans
 * l'IonPage stable de la route (voir App.tsx).
 */
export default function Rewards() {
  const { player } = useAuth();
  const { palette, mapMarker } = useThemeMode();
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

  const preview = (reward: RewardDto): ReactNode => {
    if (reward.slot === "banner") {
      return (
        <ProfileBanner
          banner={{ id: reward.id, imageUrl: reward.imageUrl ?? null }}
          className="rewards-banner"
        />
      );
    }
    if (reward.slot === "palette") return <PaletteSwatches reward={reward} />;
    if (reward.slot === "marker") {
      return (
        <MapMarkerPreview
          marker={markerForReward(reward.id)}
          className="rewards-marker"
        />
      );
    }
    return (
      <PlayerAvatar
        username={player?.username ?? "?"}
        avatarUrl={player?.avatarUrl}
        frame={reward.id}
        className="rewards-avatar"
      />
    );
  };

  // La palette et le marqueur se choisissent sur l'appareil : « Équipé » suit ceux en
  // place, pas le compte.
  const equippedId = (slot: RewardSlot, equipped: EquippedRewardsDto) => {
    if (slot === "palette") {
      return findRegionalPalette(palette)?.rewardId ?? null;
    }
    if (slot === "marker") return findMapMarker(mapMarker)?.rewardId ?? null;
    return equipped[slot];
  };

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
                  (reward) =>
                    reward.slot === slot &&
                    // Un marqueur inconnu de cette version n'aurait pas d'aperçu fidèle.
                    (slot !== "marker" || isKnownMarkerReward(reward.id)),
                )}
                equippedId={equippedId(slot, load.value.equipped)}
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
        {rewards.map((reward) => {
          const equipped = reward.unlocked && equippedId === reward.id;
          return (
            <li
              key={reward.id}
              className={`rewards-card rewards-card--${slot} sq-trophy-${reward.rarity}${reward.unlocked ? "" : " is-locked"}${equipped ? " is-equipped" : ""}`}
            >
              <div className="rewards-preview">
                {preview(reward)}
                {!reward.unlocked && (
                  <span className="rewards-lock" aria-hidden="true">
                    <IonIcon icon={lockClosedOutline} />
                  </span>
                )}
              </div>
              <div className="rewards-copy">
                <div className="rewards-title">
                  <strong>{reward.name}</strong>
                  <span className="rewards-rarity">
                    {RARITY_LABELS[reward.rarity]}
                  </span>
                </div>
                <span className="rewards-condition">{reward.description}</span>
                {reward.unlocked ? (
                  equipped ? (
                    <span className="rewards-status rewards-status--equipped">
                      <IonIcon icon={checkmarkCircle} aria-hidden="true" />
                      Équipé
                    </span>
                  ) : (
                    <Link to={APPEARANCE_PATH} className="rewards-equip">
                      Équiper dans Apparence
                      <IonIcon icon={chevronForward} aria-hidden="true" />
                    </Link>
                  )
                ) : (
                  <div className="rewards-progress">
                    <span className="rewards-status">
                      Verrouillé · {formatMetricNumber(reward.progress)} sur{" "}
                      {formatMetricNumber(reward.target)}
                    </span>
                    {reward.target > 1 && (
                      <progress
                        aria-label={`Progression de ${reward.name}`}
                        value={Math.min(reward.progress, reward.target)}
                        max={reward.target}
                      />
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
