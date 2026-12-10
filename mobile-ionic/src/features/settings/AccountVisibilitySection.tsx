import { useState } from "react";
import {
  apiClient,
  type AccountVisibility,
  type PlayerProfileDto,
} from "../../services/apiClient";
import "./AccountVisibilitySection.css";

export interface AccountVisibilitySectionProps {
  player: PlayerProfileDto | null;
  /** Recharge le compte après le changement. */
  onChanged?: () => Promise<void> | void;
}

const OPTIONS: { id: AccountVisibility; label: string; description: string }[] =
  [
    {
      id: "public",
      label: "Public",
      description:
        "Tout le monde voit ton profil complet : statistiques, abonnés et abonnements.",
    },
    {
      id: "private",
      label: "Privé",
      description:
        "Hors amis (vous vous suivez mutuellement), on ne voit que le haut de ton profil : photo, pseudo, niveau et sport pratiqué.",
    },
  ];

type SaveStatus =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "done"; message: string }
  | { state: "error"; retry: AccountVisibility };

/** Paramètres : compte public ou privé. */
const AccountVisibilitySection: React.FC<AccountVisibilitySectionProps> = ({
  player,
  onChanged,
}) => {
  const saved = player?.accountVisibility ?? "public";
  // Choix affiché ; revient à la valeur enregistrée si l'envoi échoue.
  const [choice, setChoice] = useState<AccountVisibility>(saved);
  const [status, setStatus] = useState<SaveStatus>({ state: "idle" });

  const save = async (next: AccountVisibility) => {
    setChoice(next);
    setStatus({ state: "saving" });
    try {
      await apiClient.updateAccountVisibility(next);
      await onChanged?.();
      setStatus({
        state: "done",
        message:
          next === "private"
            ? "Ton compte est privé."
            : "Ton compte est public.",
      });
    } catch {
      setChoice(saved);
      setStatus({ state: "error", retry: next });
    }
  };

  return (
    <section
      className="account-visibility-section"
      aria-labelledby="account-visibility-heading"
    >
      <div className="settings-section-heading">
        <h2 id="account-visibility-heading">Visibilité du compte</h2>
        <p>Choisis ce que les autres joueurs voient de ton profil.</p>
      </div>

      <div
        className="account-visibility-options"
        role="radiogroup"
        aria-label="Visibilité du compte"
      >
        {OPTIONS.map((option) => {
          const checked = option.id === choice;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={!player || status.state === "saving"}
              className={`account-visibility-option${checked ? " is-selected" : ""}`}
              onClick={() => {
                if (!checked) void save(option.id);
              }}
            >
              <strong>{option.label}</strong>
              <span>{option.description}</span>
            </button>
          );
        })}
      </div>

      {status.state === "saving" && (
        <p className="account-visibility-status" role="status">
          Enregistrement…
        </p>
      )}
      {status.state === "done" && (
        <p className="account-visibility-status" role="status">
          {status.message}
        </p>
      )}
      {status.state === "error" && (
        <div className="account-visibility-status is-error" role="alert">
          <p>Visibilité non enregistrée. Vérifie ta connexion.</p>
          <button type="button" onClick={() => void save(status.retry)}>
            Réessayer
          </button>
        </div>
      )}
    </section>
  );
};

export default AccountVisibilitySection;
