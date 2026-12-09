import { IonIcon } from "@ionic/react";
import { checkmarkCircle } from "ionicons/icons";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/authContext";
import { useToasts } from "../hooks/useToasts";
import { apiClient, type RewardDto } from "../services/apiClient";
import { REWARDS_PATH } from "../services/rewardPaths";
import PlayerAvatar from "./PlayerAvatar";
import "./AvatarFrameSettings.css";

type Load =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; frames: RewardDto[]; equipped: string | null };

/**
 * Choix du cadre d'avatar (#168), dans Paramètres › Apparence : seuls les cadres débloqués
 * sont proposés, plus « Aucun ». La vitrine des récompenses montre aussi les verrouillés.
 */
export default function AvatarFrameSettings() {
  const { player, refreshPlayer } = useAuth();
  const { showToast } = useToasts();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .getRewards(controller.signal)
      .then(({ rewards, equipped }) =>
        setLoad({
          state: "ready",
          frames: rewards.filter(
            (reward) => reward.slot === "frame" && reward.unlocked,
          ),
          equipped: equipped.frame,
        }),
      )
      .catch(() => {
        if (!controller.signal.aborted) setLoad({ state: "error" });
      });
    return () => controller.abort();
  }, []);

  const choose = async (frame: string | null) => {
    if (load.state !== "ready" || saving || frame === load.equipped) return;
    const previous = load.equipped;
    setSaving(true);
    setLoad({ ...load, equipped: frame });
    try {
      await apiClient.equipFrame(frame);
      // L'avatar de la barre du haut et du profil lit le cadre du joueur connecté.
      await refreshPlayer().catch(() => undefined);
    } catch {
      setLoad((current) =>
        current.state === "ready"
          ? { ...current, equipped: previous }
          : current,
      );
      showToast({ message: "Impossible de changer de cadre." });
    } finally {
      setSaving(false);
    }
  };

  const options =
    load.state === "ready"
      ? [
          { id: null, name: "Aucun", description: "Avatar sans cadre" },
          ...load.frames,
        ]
      : [];

  return (
    <section
      aria-labelledby="avatar-frame-heading"
      className="avatar-frame-settings"
    >
      <div className="settings-section-heading">
        <h2 id="avatar-frame-heading">Cadre d’avatar</h2>
      </div>

      {load.state === "loading" && (
        <p className="avatar-frame-state" role="status">
          Chargement des cadres…
        </p>
      )}
      {load.state === "error" && (
        <p className="avatar-frame-state" role="alert">
          Les cadres sont indisponibles pour le moment.
        </p>
      )}

      {load.state === "ready" && (
        <>
          <div
            className="settings-palette-grid"
            role="radiogroup"
            aria-label="Cadre d’avatar"
            aria-busy={saving}
          >
            {options.map((option) => {
              const isSelected = load.equipped === option.id;
              return (
                <button
                  key={option.id ?? "aucun"}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`settings-palette-card ${isSelected ? "is-selected" : ""}`}
                  onClick={() => void choose(option.id)}
                >
                  <span className="avatar-frame-preview">
                    <PlayerAvatar
                      username={player?.username ?? "?"}
                      avatarUrl={player?.avatarUrl}
                      frame={option.id}
                      className="avatar-frame-preview-avatar"
                    />
                  </span>
                  <span className="settings-palette-copy">
                    <strong>{option.name}</strong>
                    <small>{option.description}</small>
                  </span>
                  <IonIcon
                    className="settings-palette-check"
                    icon={checkmarkCircle}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
          <p className="avatar-frame-hint">
            {load.frames.length === 0
              ? "Aucun cadre débloqué pour l’instant. "
              : ""}
            <Link to={REWARDS_PATH}>Voir toutes les récompenses</Link>
          </p>
        </>
      )}
    </section>
  );
}
