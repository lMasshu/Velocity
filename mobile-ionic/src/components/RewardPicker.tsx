import { IonIcon } from "@ionic/react";
import { checkmarkCircle } from "ionicons/icons";
import { useId, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { RewardCollectionLoad } from "../hooks/useRewardCollection";
import type { EquippableSlot, RewardDto } from "../services/apiClient";
import { REWARDS_PATH } from "../services/rewardPaths";
import "./RewardPicker.css";

export interface RewardPickerTexts {
  title: string;
  noneName: string;
  noneDescription: string;
  loading: string;
  error: string;
  empty: string;
}

/**
 * Choix d'une récompense équipée (#168), dans Paramètres › Apparence : seules les récompenses
 * débloquées de l'emplacement sont proposées, plus « Aucun ». La vitrine des récompenses
 * montre aussi les verrouillées.
 */
export default function RewardPicker({
  slot,
  load,
  saving,
  onChoose,
  texts,
  renderPreview,
}: {
  slot: EquippableSlot;
  load: RewardCollectionLoad;
  saving: boolean;
  onChoose: (id: string | null) => void;
  texts: RewardPickerTexts;
  renderPreview: (reward: RewardDto | null) => ReactNode;
}) {
  const headingId = useId();
  const unlocked =
    load.state === "ready"
      ? load.value.rewards.filter(
          (reward) => reward.slot === slot && reward.unlocked,
        )
      : [];
  const equipped = load.state === "ready" ? load.value.equipped[slot] : null;
  const options = [
    {
      id: null,
      reward: null,
      name: texts.noneName,
      description: texts.noneDescription,
    },
    ...unlocked.map((reward) => ({
      id: reward.id,
      reward,
      name: reward.name,
      description: reward.description,
    })),
  ];

  return (
    <section
      aria-labelledby={headingId}
      className={`reward-picker reward-picker--${slot}`}
    >
      <div className="settings-section-heading">
        <h2 id={headingId}>{texts.title}</h2>
      </div>

      {load.state === "loading" && (
        <p className="reward-picker-state" role="status">
          {texts.loading}
        </p>
      )}
      {load.state === "error" && (
        <p className="reward-picker-state" role="alert">
          {texts.error}
        </p>
      )}

      {load.state === "ready" && (
        <>
          <div
            className="settings-palette-grid"
            role="radiogroup"
            aria-label={texts.title}
            aria-busy={saving}
          >
            {options.map((option) => {
              const isSelected = equipped === option.id;
              return (
                <button
                  key={option.id ?? "aucun"}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`settings-palette-card ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onChoose(option.id)}
                >
                  <span className="reward-picker-preview">
                    {renderPreview(option.reward)}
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
          <p className="reward-picker-hint">
            {unlocked.length === 0 ? `${texts.empty} ` : ""}
            <Link to={REWARDS_PATH}>Voir toutes les récompenses</Link>
          </p>
        </>
      )}
    </section>
  );
}
